// SOMENTE DESENVOLVIMENTO: envia webhooks assinados ao servidor local.
import crypto from 'node:crypto';
import { config } from '../src/config.js';
const IG_ID='17841400000000001', url=`http://localhost:${config.port}/webhooks/instagram`;
async function send(body:object){const raw=JSON.stringify(body),sig='sha256='+crypto.createHmac('sha256',config.appSecret).update(raw).digest('hex');const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Hub-Signature-256':sig},body:raw});console.log(r.status,raw.slice(0,90)+'...');}
const id=Date.now();
await send({object:'instagram',entry:[{id:IG_ID,time:id,changes:[{field:'comments',value:{id:`c${id}`,text:'Eu quero!',from:{id:`u${id}`,username:'fulano_teste'},media:{id:'m1',media_product_type:'FEED'}}}]}]});
await send({object:'instagram',entry:[{id:IG_ID,time:id,changes:[{field:'comments',value:{id:`d${id}`,text:'que lindo',from:{id:`v${id}`,username:'sem_interesse'},media:{id:'m1'}}}]}]});
await send({object:'instagram',entry:[{id:IG_ID,time:id,messaging:[{sender:{id:`u${id}`},recipient:{id:IG_ID},timestamp:id,message:{mid:`mid${id}`,text:'me manda mais info'}}]}]});
console.log('Pronto. Veja o painel (Leads, Conversas).');