// SOMENTE DESENVOLVIMENTO: cria conta fictícia e automação.
import { one, run, now } from '../src/db.js';
import { encrypt } from '../src/crypto.js';
import { config } from '../src/config.js';
import { saveAudio } from '../src/storage.js';
if (config.production || config.databaseUrl || config.supabaseUrl || config.supabaseKey) throw new Error('seed:demo é exclusivo do ambiente local PGlite.');
const igId='17841400000000001';
await run(`INSERT INTO accounts(ig_user_id,username,token_enc,token_expires_at,status,active,followers,created_at) VALUES($1,$2,$3,$4,'connected',1,1000,$5) ON CONFLICT(ig_user_id) DO NOTHING`,[igId,'conta_demo',encrypt('TOKEN_FALSO'),now()+86400*60,now()]);
const account=await one<{id:number}>('SELECT id FROM accounts WHERE ig_user_id=$1',[igId]);
if(!account) throw new Error('Não foi possível preparar a conta demo.');
const sampleRate=8000, audioData=Buffer.alloc(sampleRate*2), header=Buffer.alloc(44);
header.write('RIFF',0); header.writeUInt32LE(36+audioData.length,4); header.write('WAVEfmt ',8); header.writeUInt32LE(16,16); header.writeUInt16LE(1,20); header.writeUInt16LE(1,22); header.writeUInt32LE(sampleRate,24); header.writeUInt32LE(sampleRate*2,28); header.writeUInt16LE(2,32); header.writeUInt16LE(16,34); header.write('data',36); header.writeUInt32LE(audioData.length,40);
const wav=Buffer.concat([header,audioData]), file='demo-audio.wav';
await saveAudio(file,wav,'audio/wav');
await run(`INSERT INTO audios(account_id,name,description,category,file,mime,size,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,[account.id,'Áudio de teste','Silêncio de 1s (demo)','teste',file,'audio/wav',wav.length,now()]);
const audio=await one<{id:number}>('SELECT id FROM audios WHERE account_id=$1 AND file=$2',[account.id,file]);
if(audio) await run(`INSERT INTO automations(account_id,name,media_id,keywords,ignore_words,audio_id,created_at) SELECT $1,$2,NULL,$3,$4,$5,$6 WHERE NOT EXISTS(SELECT 1 FROM automations WHERE account_id=$1 AND name=$2)`,[account.id,'Campanha demo',JSON.stringify(['quero','tenho interesse','como funciona?']),JSON.stringify(['golpe']),audio.id,now()]);
console.log(`Demo criada: conta @conta_demo (IG ID ${igId}).`);