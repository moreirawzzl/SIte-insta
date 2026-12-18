import './helpers.js';import test from 'node:test';import assert from 'node:assert/strict';import crypto from 'node:crypto';const {verifySignature,extractJobs,summarizeWebhook}=await import('../src/webhook.js');
test('assinatura webhook válida e inválida',()=>{const b=Buffer.from('{"a":1}'),s='sha256='+crypto.createHmac('sha256','segredo-teste').update(b).digest('hex');assert.ok(verifySignature(b,s,'segredo-teste'));assert.ok(!verifySignature(b,undefined,'segredo-teste'));});
test('extrai comentários e mensagens e ignora eco/resposta',()=>{const j=extractJobs({object:'instagram',entry:[{id:'IG1',changes:[{field:'comments',value:{id:'c1',text:'quero',from:{id:'u1'}}},{field:'comments',value:{id:'c2',parent_id:'c1',from:{id:'u2'}}}],messaging:[{sender:{id:'u1'},message:{mid:'m1',text:'oi'}},{sender:{id:'IG1'},message:{mid:'m2',is_echo:true}}]}]});assert.deepEqual(j.map(x=>x.key),['c:c1','m:m1']);});
test('resume a estrutura do webhook sem registrar conteúdo privado',()=>{
 const body={object:'instagram',entry:[{id:'IG1',messaging:[{sender:{id:'U1'},message:{mid:'m1',text:'texto privado'}},{sender:{id:'U2'},message:{text:'sem id'}}]}]};
 const summary=summarizeWebhook(body);
 assert.equal(summary.object,'instagram');
 assert.equal(summary.entryCount,1);
 assert.equal(summary.messageEvents,2);
 assert.equal(summary.messagesWithMid,1);
 assert.equal(summary.messagesWithoutMid,1);
 assert.ok(!JSON.stringify(summary).includes('texto privado'));
});
test('ignora mensagens sem sender em vez de criar remetente undefined',()=>{
 const jobs=extractJobs({object:'instagram',entry:[{id:'IG1',messaging:[{message:{mid:'m1',text:'oi'}}]}]});
 assert.deepEqual(jobs,[]);
});

test('extrai confirmação de visualização em messaging e changes',()=>{
 const jobs=extractJobs({object:'instagram',entry:[{id:'IG1',messaging:[{sender:{id:'U1'},timestamp:1797557000000,read:{mid:'out-1'}}],changes:[{field:'messaging_seen',value:{sender:{id:'U2'},timestamp:1797557000,read:{mid:'out-2'}}}]}]});
 assert.deepEqual(jobs.map(x=>x.type),['seen','seen']);
 assert.equal(jobs[0].payload.senderId,'U1');
 assert.equal(jobs[0].payload.mid,'out-1');
 assert.equal(jobs[1].payload.mid,'out-2');
});
test('classifica anexos recebidos e ignora ecos da própria conta',()=>{
 const jobs=extractJobs({object:'instagram',entry:[{id:'IG1',messaging:[{sender:{id:'U1'},timestamp:1797557000,message:{mid:'img-1',attachments:[{type:'image'}]}},{sender:{id:'IG1'},message:{mid:'echo-1',text:'resposta',is_echo:true}},{sender:{id:'IG1'},is_self:true,message:{mid:'echo-2',text:'resposta'}}]}]});
 assert.equal(jobs.length,1);
 assert.equal(jobs[0].payload.kind,'image');
 assert.equal(jobs[0].payload.senderId,'U1');
});

test('extrai DMs do formato oficial entry.changes[].field messages',()=>{
 const jobs=extractJobs({object:'instagram',entry:[{id:'IG_ACCOUNT',changes:[{field:'messages',value:{sender:{id:'CUSTOMER'},recipient:{id:'IG_ACCOUNT'},timestamp:1797557000000,message:{mid:'change-mid-1',text:'olá'}}}]}]});
 assert.equal(jobs.length,1);
 assert.equal(jobs[0].type,'message');
 assert.equal(jobs[0].payload.igId,'IG_ACCOUNT');
 assert.equal(jobs[0].payload.senderId,'CUSTOMER');
 assert.equal(jobs[0].payload.mid,'change-mid-1');
 assert.equal(jobs[0].payload.text,'olá');
 assert.equal(jobs[0].payload.timestamp,1797557000000);
});
test('ignora eventos messages marcados como is_self',()=>{
 const jobs=extractJobs({object:'instagram',entry:[{id:'IG_ACCOUNT',changes:[{field:'messages',value:{sender:{id:'IG_ACCOUNT'},timestamp:1797557000,is_self:true,message:{mid:'self-mid',text:'resposta da conta'}}}]}]});
 assert.deepEqual(jobs,[]);
});

test('usa o participante externo como leitor no campo messaging_seen',()=>{
 const jobs=extractJobs({object:'instagram',entry:[{id:'IG_ACCOUNT',changes:[{field:'messaging_seen',value:{sender:{id:'IG_ACCOUNT'},recipient:{id:'CUSTOMER'},timestamp:1797557000,read:{mid:'outgoing-mid'}}}]}]});
 assert.equal(jobs.length,1);
 assert.equal(jobs[0].type,'seen');
 assert.equal(jobs[0].payload.senderId,'CUSTOMER');
});
