import crypto from 'node:crypto';import express from 'express';import path from 'node:path';
import {config,checkConfig} from './config.js';import {one,run,now,log} from './db.js';import {encrypt} from './crypto.js';import * as meta from './meta.js';import {webhookRouter} from './webhook.js';import {api} from './api.js';import {getCookie,requireAuth,setCookie,safeEqual} from './auth.js';import {enqueue,drain} from './queue.js';import {handlers,scheduleMaintenance} from './processor.js';import {useSupabaseStorage} from './storage.js';
export const startupProblems=checkConfig();const app=express();app.disable('x-powered-by');app.set('trust proxy',1);
app.use((_req,res,next)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','same-origin');next();});
app.use('/webhooks/instagram',webhookRouter);app.use(express.json({limit:'100kb'}));
app.get('/healthz',async(_req,res)=>{try{await one('SELECT 1 AS ok');res.json({status:'ok',database:'ok'});}catch{res.status(503).json({status:'degraded',database:'unavailable'});}});
app.get('/api/cron/worker',async(req,res)=>{const given=req.get('authorization')??'';if(!config.cronSecret||!safeEqual(given,`Bearer ${config.cronSecret}`))return res.status(401).json({error:'Não autorizado.'});await scheduleMaintenance();const processed=await drain(handlers,{budgetMs:40000});res.json({ok:true,processed});});
app.use('/api',api);
app.get('/connect',requireAuth,(_req,res)=>{
 if(!config.appId||!config.appSecret||!config.loginConfigId)return res.redirect('/?erro='+encodeURIComponent('Configure META_APP_ID, META_APP_SECRET e META_LOGIN_CONFIG_ID na Vercel.')+'#/contas');
 const state=crypto.randomBytes(24).toString('hex');setCookie(res,'ps_state',state,600);res.redirect(meta.authUrl(state));
});
app.get('/oauth/callback',requireAuth,async(req,res)=>{
 const back=(msg?:string)=>res.redirect((msg?'/?erro='+encodeURIComponent(msg):'/')+'#/contas');
 try{
  if(req.query.error)return back('Autorização negada ou cancelada.');
  const state=String(req.query.state??''),saved=getCookie(req,'ps_state')??'';
  if(!state||state.length!==saved.length||!crypto.timingSafeEqual(Buffer.from(state),Buffer.from(saved)))return back('Parâmetro state inválido. Tente conectar de novo.');
  setCookie(res,'ps_state','',0);
  const code=String(req.query.code??'').replace(/#_$/,'');
  if(!code)return back('A Meta não retornou o código de autorização. Tente novamente.');
  const auth=await meta.exchangeCode(code),token=auth.access_token;
  if(!token)throw new Error('A Meta não retornou um token de acesso.');
  const assets=await meta.getAssignedInstagramAccounts(token);
  if(!assets.length)throw new Error('Nenhuma conta profissional foi compartilhada. Volte à Meta e selecione pelo menos uma conta do Instagram.');
  for(const asset of assets){
   const prof=await meta.getProfile(token,asset.id),igId=String(prof.id??asset.id);
   await run("INSERT INTO accounts(ig_user_id,username,name,picture_url,token_enc,token_expires_at,token_refreshed_at,status,active,followers,created_at) VALUES($1,$2,$3,$4,$5,NULL,NULL,'connected',1,$6,$7) ON CONFLICT(ig_user_id) DO UPDATE SET username=EXCLUDED.username,name=EXCLUDED.name,picture_url=EXCLUDED.picture_url,token_enc=EXCLUDED.token_enc,token_expires_at=NULL,token_refreshed_at=NULL,status='connected',active=1,followers=EXCLUDED.followers",[igId,prof.username??asset.username,prof.name??asset.name??null,prof.profile_picture_url??asset.profile_picture_url??null,encrypt(token),prof.followers_count??asset.followers_count??null,now()]);
   const acc=(await one('SELECT id FROM accounts WHERE ig_user_id=$1',[igId]))!;
   try{await meta.subscribeWebhooks(token,igId);await log(acc.id,'info','webhooks_assinados','comments, messages');}catch(e:any){await log(acc.id,'warn','webhooks_falha',e.message);}
   await enqueue('sync',{accountId:acc.id},'sync-connect:'+acc.id+':'+Date.now());
   await log(acc.id,'info','conta_conectada','@'+(prof.username??asset.username));
  }
  back();
 }catch(e:any){await log(null,'error','oauth_falhou',e.message);back('Não foi possível conectar: '+e.message);}
});
app.use(express.static(path.join(process.cwd(),'public')));if(!useSupabaseStorage)app.use('/media',express.static(config.localAudioDir,{index:false,dotfiles:'deny'}));
app.use((err:any,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{if(err?.code==='LIMIT_FILE_SIZE')return res.status(413).json({error:'Arquivo acima de 4 MB.'});console.error(err);res.status(500).json({error:'Erro interno. Veja o registro de execução.'});});
export default app;