import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';
import { one, run, now } from './db.js';
const COOKIE='ps_session', secure=()=>config.baseUrl.startsWith('https://')?'; Secure':'';
const sign=(v:string)=>crypto.createHmac('sha256',config.sessionSecret).update(v).digest('hex');
const safeEq=(a:string,b:string)=>a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
export const safeEqual=safeEq;
export function getCookie(req:Request,name:string):string|undefined{const raw=req.headers.cookie??'';for(const part of raw.split(';')){const [k,...v]=part.trim().split('=');if(k===name)return decodeURIComponent(v.join('='));}}
export function setCookie(res:Response,name:string,value:string,maxAgeSec:number){const prev=res.getHeader('Set-Cookie');const c=`${name}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${secure()}`;res.setHeader('Set-Cookie',[...(Array.isArray(prev)?prev:prev?[String(prev)]:[]),c]);}
export function startSession(res:Response){const exp=String(Date.now()+12*3600*1000);setCookie(res,COOKIE,`${exp}.${sign(exp)}`,12*3600);}
export const endSession=(res:Response)=>setCookie(res,COOKIE,'',0);
export function isAuthed(req:Request){const v=getCookie(req,COOKIE);if(!v)return false;const [exp,sig]=v.split('.');return !!exp&&!!sig&&safeEq(sig,sign(exp))&&Number(exp)>Date.now();}
export function requireAuth(req:Request,res:Response,next:NextFunction){if(isAuthed(req))return next();if(req.path.startsWith('/api')||req.originalUrl.startsWith('/api'))return res.status(401).json({error:'Faça login.'});res.redirect('/');}
export function csrfGuard(req:Request,res:Response,next:NextFunction){if(['GET','HEAD','OPTIONS'].includes(req.method))return next();if(req.get('x-requested-with')!=='paneleiro')return res.status(403).json({error:'Requisição bloqueada (CSRF).'});next();}
export async function loginRateLimit(req:Request,res:Response,next:NextFunction){const key=`login:${req.ip??'unknown'}`;const row=await one<{n:number;reset_at:number}>('SELECT n, reset_at FROM rate_limits WHERE key=$1',[key]);if(row&&row.reset_at>now()&&row.n>=5)return res.status(429).json({error:'Muitas tentativas. Aguarde 15 minutos.'});next();}
export async function registerLoginFailure(ip:string){const timestamp=now();await run(`INSERT INTO rate_limits(key,n,reset_at) VALUES($1,1,$2) ON CONFLICT(key) DO UPDATE SET n=CASE WHEN rate_limits.reset_at<=$3 THEN 1 ELSE rate_limits.n+1 END,reset_at=CASE WHEN rate_limits.reset_at<=$3 THEN $2 ELSE rate_limits.reset_at END`,[`login:${ip}`,timestamp+900,timestamp]);}
export const checkPassword=(pw:string)=>safeEq(sign(pw),sign(config.adminPassword));