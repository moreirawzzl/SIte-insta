const $ = (selector) => document.querySelector(selector);
const MAX_FILE_SIZE = 200 * 1024 * 1024;
const FFMPEG_VERSION = '0.12.10';
const CORE_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd';
const VIDEO_EXT = new Set(['mp4','mov','mkv','avi','webm','m4v','3gp','mpeg','mpg','ts','flv','gif']);
const AUDIO_EXT = new Set(['mp3','m4a','aac','wav','flac','ogg','opus','amr']);
const IMAGE_EXT = new Set(['jpg','jpeg','png','webp','bmp']);
let selectedFile = null;
let selectedKind = null;
let ffmpeg = null;
let ffmpegReady = false;
let previewUrl = null;
let converting = false;

const page = $('#page');
const authMessage = $('#authMessage');
const fileInput = $('#file');
const drop = $('#drop');
const convertButton = $('#convert');
const statusEl = $('#status');
const progress = $('#progress');
const progressBar = $('#progressBar');

function setStatus(message, kind = '') {
  statusEl.textContent = message;
  statusEl.className = 'status' + (kind ? ' ' + kind : '');
}
function setBusy(busy) {
  converting = busy;
  convertButton.disabled = busy || !selectedFile;
  convertButton.textContent = busy ? 'Convertendo…' : 'Converter para MP4';
}
function fileExtension(name) {
  return String(name).split('.').pop().toLowerCase();
}
function classify(file) {
  const ext = fileExtension(file.name);
  if (ext === 'gif' || file.type === 'image/gif') return 'video';
  if (AUDIO_EXT.has(ext) || file.type.startsWith('audio/')) return 'audio';
  if (IMAGE_EXT.has(ext) || ['image/jpeg','image/png','image/webp'].includes(file.type)) return 'image';
  if (VIDEO_EXT.has(ext) || file.type.startsWith('video/')) return 'video';
  return null;
}
function prettySize(bytes) {
  return bytes < 1024 * 1024
    ? (bytes / 1024).toFixed(0) + ' KB'
    : (bytes / 1024 / 1024).toFixed(1) + ' MB';
}
function selectFile(file) {
  if (!file) return;
  if (file.size > MAX_FILE_SIZE) {
    selectedFile = null;
    selectedKind = null;
    $('#fileInfo').classList.remove('show');
    convertButton.disabled = true;
    setStatus('O arquivo ultrapassa o limite de 200 MB.', 'error');
    return;
  }
  const kind = classify(file);
  if (!kind) {
    selectedFile = null;
    selectedKind = null;
    $('#fileInfo').classList.remove('show');
    convertButton.disabled = true;
    setStatus('Formato não reconhecido. Envie vídeo, áudio, imagem ou GIF.', 'error');
    return;
  }
  selectedFile = file;
  selectedKind = kind;
  $('#fileName').textContent = file.name;
  $('#fileSize').textContent = prettySize(file.size);
  $('#fileInfo').classList.add('show');
  $('#durationField').classList.toggle('show', kind === 'image');
  convertButton.disabled = converting;
  $('#result').classList.remove('show');
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
  setStatus(kind === 'image'
    ? 'Imagem selecionada. Ela será transformada em um vídeo com a duração escolhida.'
    : kind === 'audio'
      ? 'Áudio selecionado. O MP4 terá uma tela escura com visualizador de áudio.'
      : 'Vídeo selecionado. O arquivo será convertido para MP4 mantendo a proporção dentro do formato escolhido.');
}

async function checkSession() {
  try {
    const response = await fetch('/api/me', { headers: { 'X-Requested-With': 'paneleiro' } });
    if (!response.ok) throw new Error('Não foi possível verificar a sessão.');
    const result = await response.json();
    if (!result.authed) {
      authMessage.hidden = false;
      authMessage.innerHTML = 'Entre no painel para usar o conversor.<br><br><a href="/" style="color:#39ff14;font-weight:700">Voltar para o login</a>';
      return;
    }
    page.hidden = false;
  } catch (error) {
    authMessage.hidden = false;
    authMessage.textContent = 'Não foi possível validar seu acesso. Abra o painel novamente e tente outra vez.';
  }
}

async function loadEngine() {
  if (ffmpegReady) return;
  setStatus('Carregando o motor de conversão (~31 MB). Isso acontece apenas na primeira utilização…');
  const [{ FFmpeg }, { toBlobURL }] = await Promise.all([
    import('https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/esm/index.js'),
    import('https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.2/dist/esm/index.js')
  ]);
  ffmpeg = new FFmpeg();
  ffmpeg.on('progress', ({ progress: value }) => {
    if (!converting || !Number.isFinite(value)) return;
    const percent = Math.max(0, Math.min(100, Math.round(value * 100)));
    progressBar.style.width = percent + '%';
    setStatus(percent ? 'Convertendo arquivo… ' + percent + '%' : 'Convertendo arquivo…');
  });
  const [coreURL, wasmURL] = await Promise.all([
    toBlobURL(CORE_BASE + '/ffmpeg-core.js', 'text/javascript'),
    toBlobURL(CORE_BASE + '/ffmpeg-core.wasm', 'application/wasm')
  ]);
  await ffmpeg.load({
    coreURL,
    wasmURL,
    classWorkerURL: window.location.origin + '/ffmpeg-worker.js'
  });
  ffmpegReady = true;
}

function outputDimensions() {
  const format = $('#aspect').value;
  if (format === 'landscape') return { width: 1920, height: 1080 };
  if (format === 'square') return { width: 1080, height: 1080 };
  return { width: 1080, height: 1920 };
}
function fitFilter(width, height) {
  return 'scale=' + width + ':' + height + ':force_original_aspect_ratio=decrease,' +
    'pad=' + width + ':' + height + ':(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p';
}
function safeOutputName(name) {
  const base = name.replace(/\.[^.]+$/, '').normalize('NFKD')
    .replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  return (base || 'video-convertido') + '.mp4';
}
function makeArgs(inputName, outputName) {
  const { width, height } = outputDimensions();
  const filter = fitFilter(width, height);
  const common = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '27', '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart'];
  if (selectedKind === 'image') {
    const seconds = $('#duration').value;
    return [
      '-loop', '1', '-framerate', '30', '-i', inputName,
      '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-t', seconds, '-vf', filter, ...common, '-c:a', 'aac', '-b:a', '128k', '-shortest', outputName
    ];
  }
  if (selectedKind === 'audio') {
    const background = 'color=c=black:s=' + width + 'x' + height + ':r=30';
    const waveWidth = Math.round(width * 0.82);
    const waveHeight = Math.max(120, Math.round(height * 0.12));
    return [
      '-f', 'lavfi', '-i', background, '-i', inputName,
      '-filter_complex',
      '[0:v]format=rgba[base];[1:a]showwaves=s=' + waveWidth + 'x' + waveHeight + ':mode=line:rate=30:colors=0x39ff14,format=rgba[wave];[base][wave]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]',
      '-map', '[v]', '-map', '1:a:0', '-shortest',
      ...common, '-c:a', 'aac', '-b:a', '128k', outputName
    ];
  }
  return [
    '-i', inputName, '-map', '0:v:0', '-map', '0:a?',
    '-vf', filter, ...common, '-c:a', 'aac', '-b:a', '128k', outputName
  ];
}
async function convert() {
  if (!selectedFile || converting) return;
  setBusy(true);
  progress.classList.add('show');
  progressBar.style.width = '2%';
  $('#result').classList.remove('show');
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
  const inputName = 'input.' + fileExtension(selectedFile.name);
  const outputName = 'output.mp4';
  try {
    await loadEngine();
    setStatus('Preparando o arquivo…');
    await ffmpeg.writeFile(inputName, new Uint8Array(await selectedFile.arrayBuffer()));
    progressBar.style.width = '8%';
    setStatus('Convertendo para MP4. Não feche esta aba…');
    let result = await ffmpeg.exec(makeArgs(inputName, outputName));
    if (result !== 0 && selectedKind === 'audio') {
      setStatus('Aplicando conversão compatível para áudio…');
      const { width, height } = outputDimensions();
      const background = 'color=c=black:s=' + width + 'x' + height + ':r=30';
      result = await ffmpeg.exec([
        '-f', 'lavfi', '-i', background, '-i', inputName,
        '-map', '0:v:0', '-map', '1:a:0', '-shortest',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '27', '-pix_fmt', 'yuv420p',
        '-r', '30', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outputName
      ]);
    }
    if (result !== 0) throw new Error('O FFmpeg não conseguiu concluir este arquivo. Tente outro formato ou um arquivo menor.');
    const data = await ffmpeg.readFile(outputName);
    const blob = new Blob([data], { type: 'video/mp4' });
    if (!blob.size) throw new Error('O arquivo convertido ficou vazio. Tente novamente.');
    previewUrl = URL.createObjectURL(blob);
    $('#preview').src = previewUrl;
    $('#preview').style.aspectRatio = outputDimensions().width + '/' + outputDimensions().height;
    const download = $('#download');
    download.href = previewUrl;
    download.download = safeOutputName(selectedFile.name);
    $('#result').classList.add('show');
    $('#help').style.display = 'none';
    progressBar.style.width = '100%';
    setStatus('Conversão concluída · ' + prettySize(blob.size), 'good');
    convertButton.textContent = 'Converter outro arquivo';
  } catch (error) {
    console.error('Falha na conversão MP4:', error);
    setStatus(error?.message || 'Não foi possível converter o arquivo.', 'error');
  } finally {
    try { await ffmpeg?.deleteFile(inputName); } catch {}
    try { await ffmpeg?.deleteFile(outputName); } catch {}
    converting = false;
    convertButton.disabled = !selectedFile;
    if (convertButton.textContent === 'Convertendo…') convertButton.textContent = 'Converter para MP4';
  }
}

fileInput.addEventListener('change', () => selectFile(fileInput.files?.[0]));
drop.addEventListener('dragover', (event) => { event.preventDefault(); drop.classList.add('drag'); });
drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
drop.addEventListener('drop', (event) => {
  event.preventDefault();
  drop.classList.remove('drag');
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    try { fileInput.files = event.dataTransfer.files; } catch {}
    selectFile(file);
  }
});
convertButton.addEventListener('click', convert);
window.addEventListener('beforeunload', () => { if (previewUrl) URL.revokeObjectURL(previewUrl); });

await checkSession();
