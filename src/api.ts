import 'express-async-errors';
import {Router} from 'express';import multer from 'multer';import crypto from 'node:crypto';import path from 'node:path';
import {one,query,run,count,now,log,getSettings,saveSettings} from './db.js';import {decrypt,encrypt} from './crypto.js';import * as meta from './meta.js';import {config} from './config.js';import {parseList} from './matcher.js';import {ALL_STATUSES} from './scoring.js';import {enqueue} from './queue.js';import {refreshLead} from './processor.js';import {saveAudio,deleteAudio,audioUrl,createAudioUploadUrl,audioExists,useSupabaseStorage} from './storage.js';import {csrfGuard,requireAuth,loginRateLimit,registerLoginFailure,checkPassword,startSession,endSession,isAuthed} from './auth.js';
export const api=Router();api.use(csrfGuard);
api.post('/login',loginRateLimit,async(req,res)=>{if(checkPassword(String(req.body?.password??''))){startSession(res);return res.json({ok:true});}await registerLoginFailure(req.ip??'x');res.status(401).json({error:'Senha incorreta.'});});
api.post('/logout',(_req,res)=>{endSession(res);res.json({ok:true});});api.get('/me',(req,res)=>res.json({authed:isAuthed(req)}));api.use(requireAuth);
const num=(v:unknown)=>(v===undefined||v===''||v===null?null:Number(v)),accountParam=(req:any)=>num(req.query.account),MAX_AUDIO=4*1024*1024;
api.get('/dashboard',async(req,res)=>{const acc=accountParam(req),days=Math.min(90,Math.max(1,Number(req.query.days)||14)),since=now()-days*86400,cutoffDay=new Date(Date.now()-days*86400000).toISOString().slice(0,10);const build=(base:any[])=>{const params=[...base];let af='';if(acc){params.push(acc);af=` AND account_id=$${params.length}`;}return {params,af};};const total=async(sql:(af:string)=>string,base:any[]=[] )=>{const b=build(base);return count(sql(b.af),b.params);};const leads=await total(af=>`SELECT COUNT(*) c FROM leads WHERE keyword_comments>0${af}`),customers=await total(af=>`SELECT COUNT(*) c FROM leads WHERE status='cliente'${af}`);const series=async(table:string,extra:string)=>{const b=build([since]),rows=await query(`SELECT to_char(to_timestamp(created_at) AT TIME ZONE 'UTC','YYYY-MM-DD') d,COUNT(*)::int c FROM ${table} WHERE ${extra}created_at>=$1${b.af} GROUP BY d`,b.params),map=new Map(rows.map((r:any)=>[r.d,r.c]));return Array.from({length:days},(_,i)=>{const d=new Date(Date.now()-(days-1-i)*86400000).toISOString().slice(0,10);return {d,c:map.get(d)??0};});};const fb=build([cutoffDay]),followerRows=await query(`SELECT account_id,MIN(day) d0,MAX(day) d1 FROM follower_snapshots WHERE day>=$1${fb.af} GROUP BY account_id`,fb.params);let followerDelta=0;for(const r of followerRows){const f=async(d:string)=>(await one('SELECT followers FROM follower_snapshots WHERE account_id=$1 AND day=$2',[r.account_id,d]))!.followers as number;followerDelta+=(await f(r.d1))-(await f(r.d0));}res.json({accounts:await count("SELECT COUNT(*) c FROM accounts WHERE status='connected'"),comments:await total(af=>`SELECT COUNT(*) c FROM comments WHERE created_at>=$1${af}`,[since]),leads,audiosSent:await total(af=>`SELECT COUNT(*) c FROM messages WHERE direction='out' AND status='sent' AND created_at>=$1${af}`,[since]),replies:await total(af=>`SELECT COUNT(*) c FROM messages WHERE direction='in' AND created_at>=$1${af}`,[since]),customers,conversionRate:leads?Math.round(customers/leads*1000)/10:0,followerDelta,commentSeries:await series('comments',''),audioSeries:await series('messages',"direction='out' AND status='sent' AND ")});});
api.get('/accounts',async(_req,res)=>res.json(await query(`SELECT a.id,a.ig_user_id,a.username,a.name,a.picture_url,a.status,a.active,a.followers,a.last_sync,a.token_expires_at,(a.page_id IS NOT NULL AND a.page_token_enc IS NOT NULL) AS messaging_ready,(SELECT COUNT(*)::int FROM automations x WHERE x.account_id=a.id AND x.active=1) automations,(SELECT COUNT(*)::int FROM leads l WHERE l.account_id=a.id) leads FROM accounts a ORDER BY a.id`)));
api.post('/accounts/:id/messaging-setup',async(req,res)=>{
 const account=await one('SELECT id,ig_user_id,token_enc FROM accounts WHERE id=$1',[req.params.id]);
 if(!account?.token_enc)return res.status(404).json({error:'Conta não encontrada ou sem token do Instagram.'});
 let pages:Awaited<ReturnType<typeof meta.getAssignedPages>>;
 try{pages=await meta.getAssignedPages(decrypt(account.token_enc));}
 catch(e:any){await log(account.id,'warn','configuracao_mensagens_pendente','O token não possui acesso às Páginas do Facebook.');return res.status(409).json({error:'A Meta não liberou acesso à Página vinculada. Na configuração de login da Meta, adicione acesso à Página e as permissões pages_show_list, pages_read_engagement e pages_manage_metadata; depois reconecte a conta.'});}
 const page=pages.find(p=>p.instagram_business_account?.id===String(account.ig_user_id));
 if(!page)return res.status(409).json({error:'Não encontrei uma Página do Facebook vinculada a esta conta do Instagram. Vincule a Página, atribua-a ao negócio/usuário do sistema e reconecte.'});
 await run('UPDATE accounts SET page_id=$1,page_token_enc=$2 WHERE id=$3',[page.id,encrypt(page.access_token),account.id]);
 await log(account.id,'info','pagina_mensagens_conectada',`page_id=${page.id}`);
 res.json({ok:true,pageName:page.name??null});
});
api.post('/accounts/:id/toggle',async(req,res)=>{await run('UPDATE accounts SET active=1-active WHERE id=$1',[req.params.id]);res.json({ok:true});});
api.post('/accounts/:id/sync',async(req,res)=>{await enqueue('sync',{accountId:Number(req.params.id)},`sync-manual:${req.params.id}:${Date.now()}`);res.json({ok:true});});
api.delete('/accounts/:id',async(req,res)=>{await run("UPDATE accounts SET token_enc=NULL,page_id=NULL,page_token_enc=NULL,status='disconnected',active=0 WHERE id=$1",[req.params.id]);await log(Number(req.params.id),'info','conta_desconectada','Token removido.');res.json({ok:true});});
api.get('/posts',async(req,res)=>{const acc=accountParam(req);res.json(await query(`SELECT * FROM posts ${acc?'WHERE account_id=$1':''} ORDER BY posted_at DESC`,acc?[acc]:[]));});
const ALLOWED=['.mp3','.m4a','.aac','.wav','.mp4'],DIRECT_AUDIO_LIMIT=20*1024*1024,AUDIO_MIME:Record<string,string>={'.mp3':'audio/mpeg','.m4a':'audio/mp4','.aac':'audio/aac','.wav':'audio/wav','.mp4':'video/mp4'},upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_AUDIO},fileFilter:(_r,f,cb)=>cb(null,ALLOWED.includes(path.extname(f.originalname).toLowerCase()))});
api.post('/audios/upload-url',async(req,res)=>{const original=path.basename(String(req.body?.fileName??'').trim()),ext=path.extname(original).toLowerCase(),size=Number(req.body?.size);if(!ALLOWED.includes(ext))return res.status(400).json({error:'Formato não suportado. Use MP3, M4A, AAC, WAV ou MP4.'});if(!Number.isSafeInteger(size)||size<1)return res.status(400).json({error:'Tamanho do arquivo inválido.'});if(size>DIRECT_AUDIO_LIMIT)return res.status(413).json({error:'O áudio deve ter no máximo 20 MB.'});if(!useSupabaseStorage)return res.status(503).json({error:'O armazenamento permanente do Supabase não está configurado.'});const file=crypto.randomUUID()+ext,mime=AUDIO_MIME[ext],uploadUrl=await createAudioUploadUrl(file);res.json({ok:true,file,mime,uploadUrl,maxSize:DIRECT_AUDIO_LIMIT});});
api.post('/audios/complete',async(req,res)=>{const file=String(req.body?.file??''),name=String(req.body?.name??'').trim().slice(0,180),ext=path.extname(file).toLowerCase(),size=Number(req.body?.size),mime=AUDIO_MIME[ext];if(path.basename(file)!==file||!/^[0-9a-f-]{36}\.(mp3|m4a|aac|wav|mp4)$/i.test(file)||!ALLOWED.includes(ext))return res.status(400).json({error:'Identificador do arquivo inválido.'});if(!Number.isSafeInteger(size)||size<1||size>DIRECT_AUDIO_LIMIT)return res.status(400).json({error:'Tamanho do áudio inválido.'});if(!await audioExists(file))return res.status(409).json({error:'O arquivo ainda não apareceu no armazenamento. Tente enviar novamente.'});try{await run('INSERT INTO audios(account_id,name,description,category,file,mime,size,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[num(req.body?.account_id),name||file,req.body?.description||null,req.body?.category||null,file,mime,size,now()]);}catch(e){await deleteAudio(file).catch(()=>{});throw e;}res.json({ok:true,warning:ext==='.mp3'?'MP3 pode ser recusado pela API. Prefira m4a, aac, wav ou mp4.':null});});
api.get('/audios',async(_req,res)=>{const rows=await query(`SELECT au.*,a.username account_username,(SELECT COUNT(*)::int FROM automations x WHERE x.audio_id=au.id) uses FROM audios au LEFT JOIN accounts a ON a.id=au.account_id ORDER BY au.id DESC`);res.json(await Promise.all(rows.map(async(r:any)=>({...r,url:await audioUrl(r.file)}))));});
api.post('/audios',upload.single('file'),async(req,res)=>{if(!req.file)return res.status(400).json({error:`Envie arquivo ${ALLOWED.join(', ')} de até 4 MB.`});const ext=path.extname(req.file.originalname).toLowerCase(),file=crypto.randomUUID()+ext;await saveAudio(file,req.file.buffer,req.file.mimetype||'audio/mp4');try{await run('INSERT INTO audios(account_id,name,description,category,file,mime,size,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[num(req.body.account_id),String(req.body.name||'').trim()||req.file.originalname,req.body.description||null,req.body.category||null,file,req.file.mimetype,req.file.size,now()]);}catch(e){await deleteAudio(file).catch(()=>{});throw e;}res.json({ok:true,warning:ext==='.mp3'?'MP3 pode ser recusado pela API. Prefira m4a, aac, wav ou mp4.':null});});
api.post('/audios/:id/toggle',async(req,res)=>{await run('UPDATE audios SET active=1-active WHERE id=$1',[req.params.id]);res.json({ok:true});});
api.delete('/audios/:id',async(req,res)=>{const au=await one('SELECT * FROM audios WHERE id=$1',[req.params.id]);if(!au)return res.status(404).json({error:'Áudio não encontrado.'});if(await count('SELECT COUNT(*) c FROM automations WHERE audio_id=$1',[au.id]))return res.status(409).json({error:'Áudio em uso por automação.'});await run('DELETE FROM audios WHERE id=$1',[au.id]);await deleteAudio(au.file);res.json({ok:true});});
api.get('/automations',async(req,res)=>{const acc=accountParam(req),rows=await query(`SELECT au.*,a.username account_username,p.permalink,ad.name audio_name,(SELECT COUNT(*)::int FROM comments c WHERE c.account_id=au.account_id AND (au.media_id IS NULL OR c.media_id=au.media_id)) comments,(SELECT COUNT(DISTINCT c.from_id)::int FROM comments c WHERE c.automation_id=au.id) leads,(SELECT COUNT(*)::int FROM messages m WHERE m.automation_id=au.id AND m.status='sent') sent,(SELECT COUNT(DISTINCT m.lead_id)::int FROM messages m WHERE m.automation_id=au.id AND m.status='sent' AND EXISTS(SELECT 1 FROM leads l WHERE l.id=m.lead_id AND l.replies>0)) replied,(SELECT COUNT(DISTINCT m.lead_id)::int FROM messages m WHERE m.automation_id=au.id AND EXISTS(SELECT 1 FROM leads l WHERE l.id=m.lead_id AND l.status='cliente')) converted FROM automations au JOIN accounts a ON a.id=au.account_id LEFT JOIN posts p ON p.account_id=au.account_id AND p.media_id=au.media_id LEFT JOIN audios ad ON ad.id=au.audio_id ${acc?'WHERE au.account_id=$1':''} ORDER BY au.id DESC`,acc?[acc]:[]);res.json(rows.map((r:any)=>({...r,keywords:JSON.parse(r.keywords),ignore_words:JSON.parse(r.ignore_words),conversionRate:r.leads?Math.round(r.converted/r.leads*1000)/10:0})));});
api.post('/automations',async(req,res)=>{const b=req.body??{},keywords=parseList(String(b.keywords??''));if(!b.account_id||!b.name||!keywords.length)return res.status(400).json({error:'Informe conta, nome e palavras-chave.'});if(!b.audio_id)return res.status(400).json({error:'Escolha áudio cadastrado. Automações não enviam texto.'});await run('INSERT INTO automations(account_id,name,media_id,keywords,ignore_words,audio_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[b.account_id,b.name,b.media_id||null,JSON.stringify(keywords),JSON.stringify(parseList(String(b.ignore_words??''))),b.audio_id,now()]);res.json({ok:true});});
api.post('/automations/:id/toggle',async(req,res)=>{await run('UPDATE automations SET active=1-active WHERE id=$1',[req.params.id]);res.json({ok:true});});
api.delete('/automations/:id',async(req,res)=>{await run('UPDATE comments SET automation_id=NULL WHERE automation_id=$1',[req.params.id]);await run('UPDATE messages SET automation_id=NULL WHERE automation_id=$1',[req.params.id]);await run('DELETE FROM automations WHERE id=$1',[req.params.id]);res.json({ok:true});});
api.get('/leads',async(req,res)=>{const acc=accountParam(req),where:string[]=[],p:any[]=[];if(acc){p.push(acc);where.push(`l.account_id=$${p.length}`);}if(req.query.status){p.push(String(req.query.status));where.push(`l.status=$${p.length}`);}if(req.query.q){p.push(`%${req.query.q}%`);where.push(`(l.username ILIKE $${p.length} OR l.notes ILIKE $${p.length})`);}const order=req.query.sort==='score'?'l.score DESC,l.last_at DESC':'l.last_at DESC';res.json(await query(`SELECT l.*,a.username account_username FROM leads l JOIN accounts a ON a.id=l.account_id ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY ${order} LIMIT 500`,p));});
api.patch('/leads/:id',async(req,res)=>{const {status,notes}=req.body??{};if(status!==undefined){if(!ALL_STATUSES.includes(status))return res.status(400).json({error:'Status inválido.'});await run('UPDATE leads SET status=$1 WHERE id=$2',[status,req.params.id]);}if(notes!==undefined)await run('UPDATE leads SET notes=$1 WHERE id=$2',[String(notes).slice(0,2000),req.params.id]);await refreshLead(Number(req.params.id));res.json({ok:true});});

api.get('/conversations',async(req,res)=>{
 const acc=accountParam(req);
 const rows=await query(`SELECT l.id AS lead_id,l.account_id,l.ig_scoped_id,l.username AS lead_username,a.username AS account_username,
  last_message.id AS last_message_id,last_message.direction AS last_direction,last_message.kind AS last_message_kind,
  last_message.text AS last_message_text,last_message.status AS last_message_status,last_message.error AS last_message_error,
  last_message.created_at AS last_message_at,last_message.read_at AS last_message_read_at,last_message.seen_at AS last_message_seen_at,
  (SELECT COUNT(*)::int FROM messages mi WHERE mi.lead_id=l.id AND mi.account_id=l.account_id AND mi.direction='in' AND mi.read_at IS NULL) AS unread_count,
  (SELECT MAX(mi.created_at) FROM messages mi WHERE mi.lead_id=l.id AND mi.account_id=l.account_id AND mi.direction='in') AS last_inbound_at,
  (SELECT MAX(mo.created_at) FROM messages mo WHERE mo.lead_id=l.id AND mo.account_id=l.account_id AND mo.direction='out') AS last_outbound_at
 FROM leads l JOIN accounts a ON a.id=l.account_id
 JOIN LATERAL (SELECT m.id,m.direction,m.kind,m.text,m.status,m.error,m.created_at,m.read_at,m.seen_at FROM messages m WHERE m.lead_id=l.id AND m.account_id=l.account_id ORDER BY m.created_at DESC,m.id DESC LIMIT 1) last_message ON TRUE
 ${acc?'WHERE l.account_id=$1':''}
 ORDER BY last_message.created_at DESC,last_message.id DESC LIMIT 250`,acc?[acc]:[]);
 res.json(rows);
});
api.get('/conversations/:leadId/messages',async(req,res)=>{
 const leadId=Number(req.params.leadId);
 if(!Number.isSafeInteger(leadId)||leadId<1)return res.status(400).json({error:'Conversa inválida.'});
 const lead=await one('SELECT id FROM leads WHERE id=$1',[leadId]);
 if(!lead)return res.status(404).json({error:'Conversa não encontrada.'});
 const rows=await query('SELECT id,lead_id,direction,kind,mid,text,status,error,created_at,read_at,delivered_at,seen_at FROM messages WHERE lead_id=$1 ORDER BY created_at DESC,id DESC LIMIT 200',[leadId]);
 res.json(rows.reverse());
});
api.post('/conversations/:leadId/read',async(req,res)=>{
 const leadId=Number(req.params.leadId);
 if(!Number.isSafeInteger(leadId)||leadId<1)return res.status(400).json({error:'Conversa inválida.'});
 const target=await one('SELECT l.id,l.ig_scoped_id,a.id account_id,a.ig_user_id,a.page_id,a.page_token_enc FROM leads l JOIN accounts a ON a.id=l.account_id WHERE l.id=$1',[leadId]);
 if(!target)return res.status(404).json({error:'Conversa não encontrada.'});
 const marked=await run("UPDATE messages SET read_at=$1,status=CASE WHEN status='received' THEN 'read' ELSE status END WHERE lead_id=$2 AND account_id=$3 AND direction='in' AND read_at IS NULL",[now(),leadId,target.account_id]);
 const latestInbound=await one("SELECT id FROM messages WHERE lead_id=$1 AND account_id=$2 AND direction='in' ORDER BY created_at DESC,id DESC LIMIT 1",[leadId,target.account_id]);
 let platformSeen=false;
 if(latestInbound&&target.page_id&&target.page_token_enc){
  try{await meta.markSeen(decrypt(target.page_token_enc),target.page_id,target.ig_scoped_id);platformSeen=true;}
  catch(e:any){await log(target.account_id,'warn','mark_seen_falhou',`lead_id=${leadId}; ${String(e?.message??'erro').slice(0,240)}`);}
 }
 res.json({ok:true,marked,platformSeen});
});
api.post('/conversations/:leadId/reply',async(req,res)=>{
 const leadId=Number(req.params.leadId),text=String(req.body?.text??'').trim();
 if(!Number.isSafeInteger(leadId)||leadId<1)return res.status(400).json({error:'Conversa inválida.'});
 if(!text)return res.status(400).json({error:'Digite uma mensagem antes de enviar.'});
 if(text.length>1000||Buffer.byteLength(text,'utf8')>1000)return res.status(400).json({error:'A mensagem deve ter no máximo 1.000 caracteres/bytes.'});
 const target=await one('SELECT l.id,l.ig_scoped_id,l.username,a.id account_id,a.ig_user_id,a.page_id,a.page_token_enc,a.status account_status FROM leads l JOIN accounts a ON a.id=l.account_id WHERE l.id=$1',[leadId]);
 if(!target)return res.status(404).json({error:'Conversa não encontrada.'});
 if(target.account_status!=='connected')return res.status(409).json({error:'A conta do Instagram não está conectada. Reconecte-a antes de responder.'});
 if(!target.page_id||!target.page_token_enc)return res.status(409).json({error:'A conta ainda não tem uma Página do Facebook vinculada e autorizada para mensagens. Em Contas, clique em Configurar mensagens e siga as permissões solicitadas pela Meta.'});
 const lastInbound=await one("SELECT created_at FROM messages WHERE lead_id=$1 AND direction='in' ORDER BY created_at DESC,id DESC LIMIT 1",[leadId]);
 if(!lastInbound||Number(lastInbound.created_at)<now()-24*60*60)return res.status(409).json({error:'A janela padrão de resposta de 24 horas do Instagram expirou. Aguarde uma nova mensagem da pessoa antes de responder.'});
 const reserved=await one("INSERT INTO messages(account_id,lead_id,direction,kind,text,status,created_at) VALUES($1,$2,'out','text',$3,'pending',$4) RETURNING id",[target.account_id,leadId,text,now()]);
 try{
  const sent=await meta.sendText(decrypt(target.page_token_enc),target.page_id,target.ig_scoped_id,text);
  if(!sent.message_id)throw new Error('A Meta não retornou o ID da mensagem enviada.');
  await run("UPDATE messages SET status='sent',mid=$1 WHERE id=$2",[sent.message_id,reserved.id]);
  await run('UPDATE leads SET last_at=$1 WHERE id=$2',[now(),leadId]);
  await log(target.account_id,'info','resposta_manual_enviada',`lead_id=${leadId}; message_id=${sent.message_id}`);
  const message=await one('SELECT id,lead_id,direction,kind,mid,text,status,error,created_at,read_at,delivered_at,seen_at FROM messages WHERE id=$1',[reserved.id]);
  return res.json({ok:true,message});
 }catch(e:any){
  const detail=String(e?.message??'Falha ao enviar mensagem.').slice(0,500);
  await run("UPDATE messages SET status='failed',error=$1 WHERE id=$2",[detail,reserved.id]);
  await log(target.account_id,'error','resposta_manual_falhou',`lead_id=${leadId}; ${detail}`);
  return res.status(502).json({error:`A Meta recusou o envio: ${detail}`});
 }
});
api.get('/messages',async(req,res)=>{const acc=accountParam(req);res.json(await query(`SELECT m.*,l.username lead_username,a.username account_username FROM messages m LEFT JOIN leads l ON l.id=m.lead_id JOIN accounts a ON a.id=m.account_id ${acc?'WHERE m.account_id=$1':''} ORDER BY m.id DESC LIMIT 200`,acc?[acc]:[]));});
api.get('/logs',async(req,res)=>{const acc=accountParam(req);res.json(await query(`SELECT * FROM logs ${acc?'WHERE account_id=$1 OR account_id IS NULL':''} ORDER BY id DESC LIMIT 100`,acc?[acc]:[]));});
api.get('/settings',async(_req,res)=>res.json({...await getSettings(),webhookUrl:`${config.baseUrl}/webhooks/instagram`,redirectUri:`${config.baseUrl}/oauth/callback`,webhookVerifyToken:config.verifyToken,dryRun:config.dryRun}));
api.put('/settings',async(req,res)=>{const cur=await getSettings(),w=req.body?.weights??{},weights={...cur.weights};for(const k of Object.keys(weights) as (keyof typeof weights)[])if(w[k]!==undefined)weights[k]=Math.max(0,Math.min(100,Number(w[k])||0));await saveSettings({weights,cooldownHours:Math.max(0,Number(req.body?.cooldownHours??cur.cooldownHours))});res.json({ok:true});});