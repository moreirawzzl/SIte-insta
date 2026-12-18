const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const routes=[['','Visão geral'],['contas','Contas conectadas'],['automacoes','Automações'],['audios','Biblioteca de áudios'],['leads','Leads'],['conversas','Conversas'],['config','Configurações']];let accounts=[],filter=localStorage.getItem('accFilter')||'';
async function api(p,o={}){o.headers={'X-Requested-With':'paneleiro',...(o.headers||{})};if(o.body&&!(o.body instanceof FormData)){o.headers['Content-Type']='application/json';o.body=JSON.stringify(o.body);}const r=await fetch('/api'+p,o),j=await r.json().catch(()=>({}));if(r.status===401&&p!=='/login'){login();throw Error('Sessão expirada');}if(!r.ok)throw Error(j.error||'Falha na solicitação');return j;}
function toast(s){const t=$('#toast');t.textContent=s;t.className='show';setTimeout(()=>t.className='',3000);}
function login(){$('#app').hidden=true;$('#login').hidden=false;}
async function boot(){$('#login').hidden=true;$('#app').hidden=false;accounts=await api('/accounts');$('#accFilter').innerHTML='<option value="">Todas as criadoras</option>'+accounts.map(a=>`<option value="${a.id}">@${esc(a.username||a.ig_user_id)}</option>`).join('');$('#accFilter').value=filter;$('#accFilter').onchange=()=>{filter=$('#accFilter').value;localStorage.setItem('accFilter',filter);render();};render();}
const q=()=>filter?'?account='+filter:'';
$('#loginForm').onsubmit=async e=>{e.preventDefault();try{await api('/login',{method:'POST',body:{password:$('#pw').value}});boot();}catch(x){$('#loginErr').textContent=x.message;}};
$('#logout').onclick=async()=>{await api('/logout',{method:'POST'});login();};

let inboxTimer=null,inboxRefreshing=false,activeConversationId=null,inboxRows=[],threadSignature='';
function stopInbox(){if(inboxTimer){clearInterval(inboxTimer);inboxTimer=null;}activeConversationId=null;threadSignature='';}
function shortTime(value){if(!value)return '';const d=new Date(Number(value)*1000);return d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});}
function readableMessage(m){if(m.text)return m.text;const labels={audio:'Áudio',image:'Imagem',video:'Vídeo',sticker:'Figurinha',attachment:'Anexo',file:'Arquivo'};return labels[m.kind]||'Mensagem recebida';}
function conversationHeaderHtml(c){return `<button type="button" class="mobile-inbox-back" id="mobileInboxBack" aria-label="Voltar para conversas"><span aria-hidden="true">‹</span><b>Conversas</b></button><div><b>@${esc(c.lead_username||c.ig_scoped_id)}</b><small>Instagram conectado: @${esc(c.account_username||'conta')}</small></div><span class="conversation-state">${esc(conversationState(c))}</span>`;}
function conversationState(c){if(c.last_direction==='in')return Number(c.unread_count)>0?'Não lida':'Aguardando resposta';if(c.last_message_status==='seen'||c.last_message_seen_at)return 'Visualizada pelo cliente';if(c.last_direction==='out')return 'Respondida';return 'Nova conversa';}
function drawConversationList(){
 const el=$('#conversationList');if(!el)return;
 const q=String($('#conversationSearch')?.value||'').toLowerCase();
 const rows=inboxRows.filter(c=>(c.lead_username||c.ig_scoped_id||'').toLowerCase().includes(q)||(c.account_username||'').toLowerCase().includes(q));
 $('#inboxCount').textContent=String(inboxRows.length);
 el.innerHTML=rows.map(c=>{const selected=Number(c.lead_id)===Number(activeConversationId),unread=Number(c.unread_count||0);return `<button type="button" class="conversation-item ${selected?'selected':''}" data-conversation="${c.lead_id}">
  <span class="conversation-avatar">${esc((c.lead_username||c.ig_scoped_id||'?').replace('@','').slice(0,1).toUpperCase())}</span>
  <span class="conversation-copy"><span class="conversation-top"><b>@${esc(c.lead_username||c.ig_scoped_id)}</b><time>${shortTime(c.last_message_at)}</time></span>
   <span class="conversation-preview">${esc(readableMessage({text:c.last_message_text,kind:c.last_message_kind}))}</span>
   <span class="conversation-bottom"><small>@${esc(c.account_username||'conta')}</small><span class="conversation-state ${unread?'unread':''}">${unread?unread+' nova(s)':esc(conversationState(c))}</span></span>
  </span></button>`;}).join('')||'<div class="empty inbox-empty">Nenhuma conversa encontrada.</div>';
}
function messageStatus(m){
 if(m.direction==='in')return m.read_at?'Lida no painel':'Recebida';
 if(m.status==='seen'||m.seen_at)return 'Visualizada pelo cliente';
 if(m.status==='failed'||m.status==='unavailable')return 'Falha no envio';
 if(m.status==='pending')return 'Enviando…';
 if(m.status==='uncertain')return 'Envio não confirmado';
 return 'Enviada';
}
async function loadConversationThread(id,forceScroll=false){
 const box=$('#chatMessages');if(!box)return;
 const rows=await api('/conversations/'+id+'/messages');
 const signature=JSON.stringify(rows.map(m=>[m.id,m.status,m.read_at,m.seen_at,m.text,m.error]));
 if(signature===threadSignature&&!forceScroll)return;
 const nearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<100;
 threadSignature=signature;
 box.innerHTML=rows.map(m=>`<article class="message-bubble ${m.direction==='out'?'outgoing':'incoming'}">
  <div class="message-content">${esc(readableMessage(m)).replace(/\n/g,'<br>')}</div>
  <div class="message-meta"><time>${shortTime(m.created_at)}</time><span>${esc(messageStatus(m))}</span></div>
  ${m.error?'<div class="message-error">'+esc(m.error)+'</div>':''}
 </article>`).join('')||'<div class="empty inbox-empty">Envie uma mensagem pelo Instagram para iniciar esta conversa.</div>';
 if(forceScroll||nearBottom)box.scrollTop=box.scrollHeight;
}
async function openConversation(id){
 activeConversationId=Number(id);threadSignature='';
 drawConversationList();
 const c=inboxRows.find(x=>Number(x.lead_id)===activeConversationId);
 const head=$('#chatHeader');
 if(!c){if(head)head.innerHTML='<span class="empty">Conversa não encontrada.</span>';return;}
 if(head)head.innerHTML=conversationHeaderHtml(c);
 document.querySelector('.inbox-layout')?.classList.add('mobile-chat-open');
 try{
  await api('/conversations/'+activeConversationId+'/read',{method:'POST'});
  c.unread_count=0;drawConversationList();
  await loadConversationThread(activeConversationId,true);
 }catch(e){toast(e.message);}
}
async function refreshInbox(){
 if(inboxRefreshing||!location.hash.replace('#/','').startsWith('conversas'))return;
 inboxRefreshing=true;
 try{
  inboxRows=await api('/conversations'+q());
  drawConversationList();
  if(!activeConversationId){const head=$('#chatHeader'),box=$('#chatMessages');if(head)head.innerHTML='<span class="empty">Selecione uma conversa.</span>';if(box)box.innerHTML='<div class="empty inbox-empty">Escolha uma conversa à esquerda para visualizar as mensagens.</div>';return;}
  const active=inboxRows.find(c=>Number(c.lead_id)===Number(activeConversationId));
  if(active){
   if(Number(active.unread_count)>0){await api('/conversations/'+activeConversationId+'/read',{method:'POST'});active.unread_count=0;drawConversationList();}
   const head=$('#chatHeader');if(head)head.innerHTML=conversationHeaderHtml(active);
   await loadConversationThread(activeConversationId,false);
  }else if(activeConversationId){activeConversationId=null;threadSignature='';document.querySelector('.inbox-layout')?.classList.remove('mobile-chat-open');$('#chatHeader').innerHTML='<span class="empty">Selecione uma conversa.</span>';$('#chatMessages').innerHTML='';}
 }catch(e){const el=$('#conversationList');if(el&&!el.innerHTML)el.innerHTML='<div class="empty">Falha ao atualizar conversas.</div>';console.warn('Inbox refresh:',e.message);}finally{inboxRefreshing=false;}
}
async function renderInbox(v){
 stopInbox();v.innerHTML=`<div class="inbox-layout">
  <section class="inbox-sidebar"><div class="inbox-sidebar-head"><div><h3>Caixa de entrada</h3><small><span id="inboxCount">0</span> conversas · atualização automática</small></div><span class="live-indicator">AO VIVO</span></div>
   <input id="conversationSearch" type="search" placeholder="Buscar conversa..." aria-label="Buscar conversa">
   <div id="conversationList" class="conversation-list"><div class="empty">Carregando conversas…</div></div>
  </section>
  <section class="chat-panel"><div id="chatHeader" class="chat-header"><span class="empty">Selecione uma conversa.</span></div>
   <div id="chatMessages" class="chat-messages"><div class="empty">Suas conversas aparecerão aqui.</div></div>
   <form id="replyForm" class="reply-form"><textarea id="replyText" rows="2" maxlength="1000" placeholder="Escreva uma resposta..." required></textarea><div class="reply-footer"><small>Respostas em texto · janela padrão de 24h do Instagram</small><button class="btn primary" type="submit" id="sendReply">Enviar</button></div></form>
  </section>
 </div>`;
 $('#conversationSearch').addEventListener('input',drawConversationList);
 v.onclick=e=>{if(!e.target.closest('#mobileInboxBack'))return;activeConversationId=null;threadSignature='';document.querySelector('.inbox-layout')?.classList.remove('mobile-chat-open');const head=$('#chatHeader'),box=$('#chatMessages');if(head)head.innerHTML='<span class="empty">Selecione uma conversa.</span>';if(box)box.innerHTML='<div class="empty inbox-empty">Escolha uma conversa à esquerda para visualizar as mensagens.</div>';drawConversationList();};
 $('#conversationList').addEventListener('click',e=>{const b=e.target.closest('[data-conversation]');if(b)openConversation(b.dataset.conversation);});
 $('#replyForm').addEventListener('submit',async e=>{
  e.preventDefault();const field=$('#replyText'),button=$('#sendReply'),text=field.value.trim();
  if(!activeConversationId||!text)return;
  button.disabled=true;button.textContent='Enviando…';
  try{await api('/conversations/'+activeConversationId+'/reply',{method:'POST',body:{text}});field.value='';await refreshInbox();await loadConversationThread(activeConversationId,true);toast('Mensagem enviada pelo Instagram.');}
  catch(x){toast(x.message);}
  finally{button.disabled=false;button.textContent='Enviar';field.focus();}
 });
 await refreshInbox();
 inboxTimer=setInterval(()=>{if(location.hash.replace('#/','').split('?')[0]==='conversas')refreshInbox();},2500);
}

let audioUploadRunning=false;
let audioFfmpeg=null;
let audioFfmpegLoading=null;
let audioProgressHandler=null;
const AUDIO_SOURCE_LIMIT=150*1024*1024;
const AUDIO_OUTPUT_LIMIT=20*1024*1024;
const AUDIO_SOURCE_EXTENSIONS=new Set(['mp3','mp2','m4a','m4b','aac','wav','wave','flac','ogg','oga','opus','amr','wma','aiff','aif','ape','mp4','m4v','mov','mkv','avi','webm','3gp','mpeg','mpg','ts','mts','m2ts','flv']);
function setAudioUploadStatus(message){const el=$('#audioUploadStatus');if(el){el.hidden=!message;el.textContent=message||'';}}
function safeMediaExtension(name){const ext=String(name).split('.').pop().toLowerCase().replace(/[^a-z0-9]/g,'');return AUDIO_SOURCE_EXTENSIONS.has(ext)?ext:'bin';}
async function fetchBlobUrl(url,type){const response=await fetch(url);if(!response.ok)throw new Error('Não foi possível baixar o motor de conversão. Tente novamente.');return URL.createObjectURL(new Blob([await response.arrayBuffer()],{type}));}
async function getAudioFfmpeg(){
 if(audioFfmpeg)return audioFfmpeg;
 if(audioFfmpegLoading)return audioFfmpegLoading;
 audioFfmpegLoading=(async()=>{
  setAudioUploadStatus('Preparando conversor MP3 pela primeira vez…');
  const {FFmpeg}=await import('/vendor/ffmpeg/index.js');
  const engine=new FFmpeg();
  engine.on('progress',({progress})=>{if(typeof audioProgressHandler==='function'&&Number.isFinite(progress))audioProgressHandler(Math.max(0,Math.min(100,Math.round(progress*100))));});
  const base='https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd';
  let coreURL,wasmURL;
  try{
   [coreURL,wasmURL]=await Promise.all([fetchBlobUrl(base+'/ffmpeg-core.js','text/javascript'),fetchBlobUrl(base+'/ffmpeg-core.wasm','application/wasm')]);
   await engine.load({coreURL,wasmURL});
   audioFfmpeg=engine;
   return engine;
  }catch(error){engine.terminate();throw error;}
  finally{if(coreURL)URL.revokeObjectURL(coreURL);if(wasmURL)URL.revokeObjectURL(wasmURL);}
 })();
 try{return await audioFfmpegLoading;}finally{audioFfmpegLoading=null;}
}
async function convertMediaToMp3(file){
 const extension=safeMediaExtension(file.name);
 const unique=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);
 const inputName='source-'+unique+'.'+extension;
 const outputName='audio-'+unique+'.mp3';
 const engine=await getAudioFfmpeg();
 audioProgressHandler=percent=>setAudioUploadStatus('Convertendo para MP3… '+percent+'%');
 try{
  setAudioUploadStatus('Lendo arquivo para conversão…');
  await engine.writeFile(inputName,new Uint8Array(await file.arrayBuffer()));
  setAudioUploadStatus('Convertendo para MP3…');
  const code=await engine.exec(['-i',inputName,'-map','0:a:0','-vn','-codec:a','libmp3lame','-b:a','128k','-ar','44100','-ac','2',outputName]);
  if(code!==0)throw new Error('Não encontrei áudio nesse arquivo. Escolha um arquivo de áudio ou um vídeo que tenha som.');
  const data=await engine.readFile(outputName);
  if(!data||!data.length)throw new Error('A conversão não gerou um áudio válido.');
  if(data.length>AUDIO_OUTPUT_LIMIT)throw new Error('O MP3 convertido passou de 20 MB. Use um arquivo mais curto.');
  const base=String(file.name).replace(/\.[^.]+$/,'').replace(/[\/\\]+/g,'-').trim()||'audio';
  return new File([data],base+'.mp3',{type:'audio/mpeg'});
 }finally{
  audioProgressHandler=null;
  try{await engine.deleteFile(inputName);}catch{}
  try{await engine.deleteFile(outputName);}catch{}
 }
}
async function uploadToAudioLibrary(file){
 if(file.size>AUDIO_SOURCE_LIMIT)throw new Error('O arquivo original deve ter no máximo 150 MB.');
 const extension=String(file.name).split('.').pop().toLowerCase();
 const isMedia=file.type.startsWith('audio/')||file.type.startsWith('video/')||AUDIO_SOURCE_EXTENSIONS.has(extension);
 if(!isMedia)throw new Error('Escolha um arquivo de áudio ou vídeo. Documentos e imagens não possuem uma faixa de áudio para extrair.');
 let uploadFile=file;
 if(extension!=='mp3'||file.size>AUDIO_OUTPUT_LIMIT){
  uploadFile=await convertMediaToMp3(file);
 }else if(file.type&&file.type!=='audio/mpeg'&&file.type!=='audio/mp3'){
  uploadFile=await convertMediaToMp3(file);
 }
 if(uploadFile.size>AUDIO_OUTPUT_LIMIT)throw new Error('O áudio final precisa ter no máximo 20 MB.');
 setAudioUploadStatus('Enviando MP3 para a biblioteca…');
 const prepared=await api('/audios/upload-url',{method:'POST',body:{fileName:uploadFile.name,size:uploadFile.size}});
 const sent=await fetch(prepared.uploadUrl,{method:'PUT',headers:{'Content-Type':prepared.mime},body:uploadFile});
 if(!sent.ok){
  let detail=await sent.text();try{const parsed=JSON.parse(detail);detail=parsed.message||parsed.error||detail;}catch{}
  throw new Error('Falha no armazenamento ('+sent.status+'): '+String(detail).slice(0,180));
 }
 await api('/audios/complete',{method:'POST',body:{file:prepared.file,name:uploadFile.name,size:uploadFile.size,mime:prepared.mime}});
}

async function render(){stopInbox();const key=(location.hash.replace('#/','').split('?')[0]||''),route=routes.find(r=>r[0]===key)||routes[0];$('#title').textContent=route[1];$('#nav').innerHTML=routes.map(([k,v])=>`<a class="${k===key?'on':''}" href="#/${k}">${v}</a>`).join('');$('.filter').hidden=key==='config';const v=$('#view');v.innerHTML='<div class="empty">Carregando…</div>';try{
if(key===''){const d=await api('/dashboard'+q());v.innerHTML=`<div class="strip">${[['Contas conectadas',d.accounts],['Comentários',d.comments],['Leads identificados',d.leads],['Áudios enviados',d.audiosSent],['Respostas',d.replies],['Clientes',d.customers],['Conversão',d.conversionRate+'%'],['Variação seguidores',d.followerDelta]].map(x=>`<div><b>${x[1]??0}</b><span>${x[0]}</span></div>`).join('')}</div><div class="panel"><h3>Paneleiro Social</h3><p class="sub">Resumo operacional das contas conectadas.</p><p>Use o menu para gerenciar contas, campanhas, áudios e leads.</p></div>`;}
else if(key==='contas'){accounts=await api('/accounts');v.innerHTML=`<div class="toolbar"><a class="btn primary" href="/connect">Conectar conta do Instagram</a></div><div class="panel">${accounts.map(a=>`<div class="accrow"><div class="avatar">${esc((a.username||'?')[0].toUpperCase())}</div><div><h3>@${esc(a.username||a.ig_user_id)}</h3><span class="pill ${a.status==='connected'?'ok':'bad'}">${esc(a.status)}</span><div class="meta">${a.followers??'—'} seguidores · ${a.leads} leads</div></div><div class="actions"><button class="btn sm" data-sync="${a.id}">Sincronizar</button><button class="btn sm" data-page-setup="${a.id}">${a.messaging_ready?"Atualizar Página":"Configurar mensagens"}</button><button class="btn sm" data-toggle="${a.id}">Pausar/ativar</button><button class="btn sm danger" data-disc="${a.id}">Desconectar</button></div></div>`).join('')||'<p>Nenhuma conta conectada.</p>'}</div>`;}
else if(key==='automacoes'){const a=await api('/automations'+q());v.innerHTML=`<div class="toolbar"><button class="btn primary" id="newAuto">Nova automação</button></div><div class="panel"><table><tr><th>Campanha</th><th>Conta</th><th>Palavras</th><th>Áudios</th><th>Status</th><th></th></tr>${a.map(x=>`<tr><td>${esc(x.name)}</td><td>@${esc(x.account_username)}</td><td>${x.keywords.map(esc).join(', ')}</td><td>${x.sent}</td><td>${x.active?'Ativa':'Pausada'}</td><td><button class="btn sm" data-auto-toggle="${x.id}">Alternar</button><button class="btn sm danger" data-auto-del="${x.id}">Excluir</button></td></tr>`).join('')}</table></div>`;$('#newAuto').onclick=async()=>{const aud=await api('/audios'),posts=accounts.length?await api('/posts?account='+accounts[0].id):[];const name=prompt('Nome da campanha');if(!name)return;const keywords=prompt('Palavras-chave separadas por vírgula');if(!keywords)return;const audio_id=prompt('ID do áudio cadastrado: '+aud.map(x=>x.id+': '+x.name).join(' | '));if(!audio_id)return;await api('/automations',{method:'POST',body:{account_id:accounts[0].id,name,keywords,audio_id,media_id:posts[0]?.media_id||''}});render();};}
else if(key==='audios'){const a=await api('/audios');v.innerHTML=`<div class="toolbar"><button class="btn primary" id="upload">Enviar áudio</button><small id="audioUploadStatus" class="sub" role="status" aria-live="polite" hidden></small></div><div class="panel"><table><tr><th>Áudio</th><th>Categoria</th><th>Prévia</th><th>Uso</th><th>Status</th></tr>${a.map(x=>`<tr><td>${esc(x.name)}</td><td>${esc(x.category||'—')}</td><td><audio controls src="${esc(x.url)}"></audio></td><td>${x.uses}</td><td>${x.active?'Ativo':'Inativo'}</td></tr>`).join('')}</table></div>`;}
else if(key==='leads'){const a=await api('/leads'+q());v.innerHTML=`<div class="panel"><table><tr><th>Usuário</th><th>Status</th><th>Pontos</th><th>Comentários</th><th>Áudios</th><th>Respostas</th></tr>${a.map(x=>`<tr><td>@${esc(x.username||x.ig_scoped_id)}</td><td>${esc(x.status)}</td><td>${x.score}</td><td>${x.comments_count}</td><td>${x.audios_sent}</td><td>${x.replies}</td></tr>`).join('')}</table></div>`;}
else if(key==='conversas'){await renderInbox(v);}
else{const s=await api('/settings');v.innerHTML=`<div class="panel"><h3>Configurações</h3><p>Webhook callback: <code>${esc(s.webhookUrl)}</code></p><p>Token de verificação: <code>${esc(s.webhookVerifyToken)}</code></p><p>OAuth: <code>${esc(s.redirectUri)}</code></p><p>Modo simulado: ${s.dryRun?'Sim':'Não'}</p><p>Intervalo entre áudios: ${s.cooldownHours} horas</p></div>`;}
}catch(e){v.innerHTML=`<div class="empty"><b>Não foi possível carregar</b>${esc(e.message)}</div>`;}}
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;try{if(b.dataset.sync){await api('/accounts/'+b.dataset.sync+'/sync',{method:'POST'});toast('Sincronização agendada');render();}if(b.dataset.pageSetup){b.disabled=true;try{const result=await api('/accounts/'+b.dataset.pageSetup+'/messaging-setup',{method:'POST'});toast('Página '+(result.pageName||'vinculada')+' pronta para mensagens.');render();}finally{b.disabled=false;}}if(b.dataset.toggle){await api('/accounts/'+b.dataset.toggle+'/toggle',{method:'POST'});render();}if(b.dataset.disc&&confirm('Desconectar conta?')){await api('/accounts/'+b.dataset.disc,{method:'DELETE'});render();}if(b.dataset.autoToggle){await api('/automations/'+b.dataset.autoToggle+'/toggle',{method:'POST'});render();}if(b.dataset.autoDel&&confirm('Excluir campanha?')){await api('/automations/'+b.dataset.autoDel,{method:'DELETE'});render();}if(b.id==='upload'){if(audioUploadRunning)return;const input=document.createElement('input');input.type='file';input.accept='audio/*,video/*,.mp3,.mp2,.m4a,.m4b,.aac,.wav,.flac,.ogg,.oga,.opus,.amr,.wma,.aiff,.ape,.mp4,.m4v,.mov,.mkv,.avi,.webm,.3gp,.mpeg,.mpg,.ts,.mts,.m2ts,.flv';input.onchange=async()=>{const file=input.files?.[0];if(!file)return;audioUploadRunning=true;b.disabled=true;try{await uploadToAudioLibrary(file);setAudioUploadStatus('');toast('Áudio MP3 enviado para a biblioteca.');await render();}catch(x){setAudioUploadStatus('');toast(x.message||'Não foi possível enviar o áudio.');}finally{audioUploadRunning=false;if(b.isConnected)b.disabled=false;}};input.click();}}catch(x){toast(x.message);}});
window.addEventListener('hashchange',render);api('/me').then(m=>m.authed?boot():login()).catch(login);