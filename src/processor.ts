import {one,query,run,count,now,log,getSettings} from './db.js';
import {decrypt,encrypt} from './crypto.js';
import * as meta from './meta.js';
import {MetaError} from './meta.js';
import {matchesAutomation} from './matcher.js';
import {autoStatus,computeScore} from './scoring.js';
import {enqueue} from './queue.js';
import {audioUrl} from './storage.js';
export const deps={sendAudio:(token:string,igUserId:string,to:{comment_id:string}|{id:string},url:string)=>meta.sendAudio(token,igUserId,to,url),sendText:meta.sendText,markSeen:meta.markSeen,getUserProfile:meta.getUserProfile};
export type CommentJob={igId:string;commentId:string;mediaId?:string;fromId:string;username?:string;text:string};
export type MessageJob={igId:string;senderId:string;mid:string;text?:string;kind?:string;hasAudio?:boolean;timestamp?:number};
export type SeenJob={igId:string;senderId:string;mid?:string;watermark?:number;timestamp?:number};
const getAccountByIg=(igId:string)=>one('SELECT * FROM accounts WHERE ig_user_id=$1',[igId]);
async function upsertLead(accountId:number,igsid:string,username?:string|null){return (await one(`INSERT INTO leads(account_id,ig_scoped_id,username,first_at,last_at) VALUES($1,$2,$3,$4,$4) ON CONFLICT(account_id,ig_scoped_id) DO UPDATE SET username=COALESCE(EXCLUDED.username,leads.username),last_at=EXCLUDED.last_at RETURNING *`,[accountId,igsid,username??null,now()]))!;}
export async function refreshLead(leadId:number){const l=await one('SELECT * FROM leads WHERE id=$1',[leadId]);if(!l)return;const status=autoStatus(l),score=computeScore({...l,status},(await getSettings()).weights);await run('UPDATE leads SET status=$1,score=$2 WHERE id=$3',[status,score,leadId]);}
export function pickAutomation(automations:any[],mediaId:string|undefined,text:string){const candidates=automations.filter(a=>!a.media_id||a.media_id===mediaId),hits=candidates.filter(a=>matchesAutomation(text,JSON.parse(a.keywords),JSON.parse(a.ignore_words)));return hits.find(a=>a.media_id)??hits[0];}
export async function processComment(p:CommentJob){const acc=await getAccountByIg(p.igId);if(!acc)return log(null,'warn','comentario_conta_desconhecida',p.igId);if(p.fromId===acc.ig_user_id)return;const inserted=await run('INSERT INTO comments(account_id,comment_id,media_id,from_id,username,text,created_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(comment_id) DO NOTHING',[acc.id,p.commentId,p.mediaId??null,p.fromId,p.username??null,p.text,now()]);const lead=await upsertLead(acc.id,p.fromId,p.username);if(inserted>0){await run('UPDATE leads SET comments_count=comments_count+1 WHERE id=$1',[lead.id]);const autos=await query('SELECT * FROM automations WHERE account_id=$1 AND active=1',[acc.id]),auto=pickAutomation(autos,p.mediaId,p.text);if(auto){await run('UPDATE comments SET automation_id=$1 WHERE comment_id=$2',[auto.id,p.commentId]);await run('UPDATE leads SET keyword_comments=keyword_comments+1 WHERE id=$1',[lead.id]);}await refreshLead(lead.id);}const row=await one('SELECT automation_id FROM comments WHERE comment_id=$1',[p.commentId]);if(!row?.automation_id)return;await sendAudioReply(acc,lead.id,row.automation_id,{comment_id:p.commentId},p.commentId);}
async function sendAudioReply(acc:any,leadId:number,automationId:number,to:{comment_id:string}|{id:string},commentId:string|null){const auto=await one('SELECT * FROM automations WHERE id=$1',[automationId]),audio=auto?.audio_id?await one('SELECT * FROM audios WHERE id=$1',[auto.audio_id]):null,skip=(reason:string)=>log(acc.id,'info','audio_nao_enviado',reason);if(!acc.active||acc.status!=='connected'||!acc.token_enc)return skip('conta pausada ou desconectada');if(!audio||!audio.active)return skip('automação sem áudio ativo');const lead=await one('SELECT * FROM leads WHERE id=$1',[leadId]),cooldown=(await getSettings()).cooldownHours*3600;if(lead.last_audio_at&&now()-lead.last_audio_at<cooldown)return skip('lead dentro do intervalo mínimo entre áudios');const reserved=await one("INSERT INTO messages(account_id,lead_id,automation_id,comment_id,direction,kind,status,created_at) VALUES($1,$2,$3,$4,'out','audio','pending',$5) ON CONFLICT DO NOTHING RETURNING id",[acc.id,leadId,automationId,commentId,now()]);if(!reserved)return;try{const r=await deps.sendAudio(decrypt(acc.token_enc),acc.ig_user_id,to,await audioUrl(audio.file));await run("UPDATE messages SET status='sent',mid=$1 WHERE id=$2",[r.message_id??null,reserved.id]);await run('UPDATE leads SET audios_sent=audios_sent+1,last_audio_at=$1 WHERE id=$2',[now(),leadId]);await refreshLead(leadId);await log(acc.id,'info','audio_enviado',`lead ${lead.username??lead.ig_scoped_id} · ${audio.name}`);}catch(e:any){const rateLimited=e instanceof MetaError&&(e.status===429||[4,17,32,613].includes(e.code??-1));if(rateLimited){await run('DELETE FROM messages WHERE id=$1',[reserved.id]);throw e;}const tokenProblem=e instanceof MetaError&&e.tokenInvalid,ambiguous=e instanceof MetaError&&(e.status===0||e.status>=500);await run('UPDATE messages SET status=$1,error=$2 WHERE id=$3',[ambiguous?'uncertain':'unavailable',String(e.message).slice(0,500),reserved.id]);await run("UPDATE leads SET status='atendimento_humano' WHERE id=$1 AND status NOT IN ('cliente','nao_interessado')",[leadId]);if(tokenProblem)await run("UPDATE accounts SET status='expired' WHERE id=$1",[acc.id]);await log(acc.id,'warn',ambiguous?'audio_resultado_incerto':'audio_indisponivel',`${e.message}. Atendimento manual necessário; nenhum texto foi enviado.`);}}
export async function processMessage(p:MessageJob){
 const acc=await getAccountByIg(p.igId);
 if(!acc){await log(null,'warn','mensagem_conta_desconhecida',`ig_user_id=${p.igId}`);return;}
 if(p.senderId===acc.ig_user_id){await log(acc.id,'info','mensagem_propria_ignorada','evento enviado pela própria conta');return;}
 const eventTime=Number(p.timestamp??0),createdAt=eventTime>0?Math.floor(eventTime>1e12?eventTime/1000:eventTime):now();
 const lead=await upsertLead(acc.id,p.senderId);
 await run('UPDATE leads SET last_at=GREATEST(last_at,$1) WHERE id=$2',[createdAt,lead.id]);
 const kind=p.kind??(p.hasAudio?'audio':'text');
 const inserted=await run("INSERT INTO messages(account_id,lead_id,direction,kind,mid,text,status,created_at) VALUES($1,$2,'in',$3,$4,$5,'received',$6) ON CONFLICT DO NOTHING",[acc.id,lead.id,kind,p.mid,p.text??null,createdAt]);
 if(!inserted){await log(acc.id,'info','mensagem_duplicada','evento repetido ignorado pela chave de idempotência');return;}
 if(!lead.username&&acc.token_enc){try{const prof=await deps.getUserProfile(decrypt(acc.token_enc),p.senderId);if(prof?.username)await run('UPDATE leads SET username=$1 WHERE id=$2',[prof.username,lead.id]);}catch{}}
 if(lead.conversations===0)await run('UPDATE leads SET conversations=1 WHERE id=$1',[lead.id]);
 if(lead.audios_sent>0)await run('UPDATE leads SET replies=replies+1 WHERE id=$1',[lead.id]);
 await refreshLead(lead.id);
 await log(acc.id,'info','mensagem_recebida',`tipo=${kind}; lead_id=${lead.id}; status=received`);
}

function eventSeconds(value?:number){const n=Number(value??0);return n>0?Math.floor(n>1e12?n/1000:n):now();}

export async function processSeen(p:SeenJob){
 const acc=await getAccountByIg(p.igId);
 if(!acc)return;
 const lead=await one('SELECT id FROM leads WHERE account_id=$1 AND ig_scoped_id=$2',[acc.id,p.senderId]);
 if(!lead)return;
 const seenAt=eventSeconds(p.timestamp);
 let changed=0;
 if(p.mid){
  const target=await one('SELECT id FROM messages WHERE lead_id=$1 AND direction=\'out\' AND mid=$2',[lead.id,p.mid]);
  if(target)changed=await run("UPDATE messages SET seen_at=COALESCE(seen_at,$1),status=CASE WHEN status IN ('sent','delivered') THEN 'seen' ELSE status END WHERE lead_id=$2 AND direction='out' AND id<=$3",[seenAt,lead.id,target.id]);
  else if(p.watermark)changed=await run("UPDATE messages SET seen_at=COALESCE(seen_at,$1),status=CASE WHEN status IN ('sent','delivered') THEN 'seen' ELSE status END WHERE lead_id=$2 AND direction='out' AND created_at<=$3",[seenAt,lead.id,eventSeconds(p.watermark)]);
  else changed=await run("UPDATE messages SET seen_at=COALESCE(seen_at,$1),status=CASE WHEN status IN ('sent','delivered') THEN 'seen' ELSE status END WHERE lead_id=$2 AND direction='out' AND created_at<=$3",[seenAt,lead.id,seenAt]);
 }else if(p.watermark){
  changed=await run("UPDATE messages SET seen_at=COALESCE(seen_at,$1),status=CASE WHEN status IN ('sent','delivered') THEN 'seen' ELSE status END WHERE lead_id=$2 AND direction='out' AND created_at<=$3",[seenAt,lead.id,eventSeconds(p.watermark)]);
 }else{
  const latest=await one("SELECT id FROM messages WHERE lead_id=$1 AND direction='out' ORDER BY created_at DESC,id DESC LIMIT 1",[lead.id]);
  if(latest)changed=await run("UPDATE messages SET seen_at=COALESCE(seen_at,$1),status=CASE WHEN status IN ('sent','delivered') THEN 'seen' ELSE status END WHERE id=$2",[seenAt,latest.id]);
 }
 if(changed)await log(acc.id,'info','mensagens_visualizadas',`lead_id=${lead.id}; mensagens=${changed}`);
}
export async function syncAccount(accountId:number){const acc=await one('SELECT * FROM accounts WHERE id=$1',[accountId]);if(!acc?.token_enc)return;const token=decrypt(acc.token_enc);try{const prof=await meta.getProfile(token,acc.ig_user_id);await run('UPDATE accounts SET username=$1,name=$2,picture_url=$3,followers=$4,last_sync=$5,status=$6 WHERE id=$7',[prof.username,prof.name??null,prof.profile_picture_url??null,prof.followers_count??null,now(),'connected',acc.id]);if(typeof prof.followers_count==='number')await run('INSERT INTO follower_snapshots(account_id,day,followers) VALUES($1,$2,$3) ON CONFLICT(account_id,day) DO UPDATE SET followers=EXCLUDED.followers',[acc.id,new Date().toISOString().slice(0,10),prof.followers_count]);for(const m of await meta.listMedia(token,acc.ig_user_id))await run('INSERT INTO posts(account_id,media_id,permalink,caption,posted_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(account_id,media_id) DO UPDATE SET permalink=EXCLUDED.permalink,caption=EXCLUDED.caption',[acc.id,m.id,m.permalink??null,(m.caption??'').slice(0,200),m.timestamp??null]);await log(acc.id,'info','sincronizado',`@${prof.username}`);}catch(e:any){if(e instanceof MetaError&&e.tokenInvalid){await run("UPDATE accounts SET status='expired' WHERE id=$1",[acc.id]);await log(acc.id,'error','token_invalido','Reconecte a conta.');return;}throw e;}}
export async function refreshTokens(){ /* Unified Login usa token de integração empresarial sem renovação periódica. */ }
export const handlers={comment:processComment,message:processMessage,seen:processSeen,sync:(p:{accountId:number})=>syncAccount(p.accountId),refresh_tokens:()=>refreshTokens()};
export async function scheduleMaintenance(){const bucket6h=Math.floor(Date.now()/(6*3600*1000));for(const a of await query("SELECT id FROM accounts WHERE status='connected'"))await enqueue('sync',{accountId:a.id},`sync:${a.id}:${bucket6h}`);}
export const pendingJobs=()=>count("SELECT COUNT(*) c FROM jobs WHERE status IN ('pending','running')");