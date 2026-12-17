import crypto from 'node:crypto';
import { config } from './config.js';
const key=crypto.scryptSync(config.tokenKey,'paneleiro-social-v1',32);
export function encrypt(plain:string){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv),ct=Buffer.concat([c.update(plain,'utf8'),c.final()]);return [iv,c.getAuthTag(),ct].map(b=>b.toString('base64')).join('.');}
export function decrypt(s:string){const [iv,tag,ct]=s.split('.').map(x=>Buffer.from(x,'base64')),d=crypto.createDecipheriv('aes-256-gcm',key,iv);d.setAuthTag(tag);return Buffer.concat([d.update(ct),d.final()]).toString('utf8');}