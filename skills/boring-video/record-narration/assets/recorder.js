'use strict';
const $ = id => document.getElementById(id);
const UI = window.RecorderUI;
let sessionTakes = [], handed = null, segmentState = null, activeSegment = null;
let mode = localStorage.getItem('narration-mode') || 'segments';
$('mode').value = mode;
const key = `recorder-token:${location.host}`;
const token = location.hash.slice(1) || sessionStorage.getItem(key) || '';
sessionStorage.setItem(key, token);
history.replaceState(null, '', location.pathname);
let recorder, stream, cameraStream, context, analyser, levelData, takeId, chunks = [], nextUpload = 0, uploadQueue = Promise.resolve();
let busy = false, selected = null, started = 0, elapsed = 0, scrollOn = false, lastFrame = 0, scrollCarry = 0;
let playerURL, backupURL, activeRegion, captureWarning;
const regions = WaveSurfer.Regions.create();
const waveform = WaveSurfer.create({container: '#waveform', media: $('player'),
  height: 76, waveColor: '#ABA496', progressColor: '#57534A', cursorColor: '#26251F',
  plugins: [regions]});
regions.enableDragSelection({color: 'rgba(47,94,140,.13)'});
function selection(region) {
  activeRegion = region;
  regions.getRegions().filter(item => item !== region).forEach(item => item.remove());
  $('selection').textContent = `${region.start.toFixed(2)} - ${region.end.toFixed(2)} 秒`;
  $('playSelection').disabled = busy || recorder?.state === 'recording' || recorder?.state === 'paused';
}
regions.on('region-created', selection);
regions.on('region-updated', selection);
$('playSelection').addEventListener('click', () => activeRegion?.play(true));
const message = text => { UI.say(text); UI.showNotice({kind: 'warn', title: text}); };
function phase(next, info = {}) { UI.setPhase(next, {chunks: nextUpload, total: chunks.length, ...info}); }
function savedPhase() {
  const take = sessionTakes.find(take => take.id === selected);
  phase(take ? 'saved' : 'idle', {take});
}
async function api(path, body) {
  const headers = {'X-Recorder-Token': token};
  if (body !== undefined && !(body instanceof Blob)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const response = await fetch(path, {method: body === undefined ? 'GET' : 'POST', headers, body});
  if (!response.ok) {
    const data = await response.json();
    const error = new Error(data.error || `请求失败 (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}
function controls() {
  const active = recorder && recorder.state !== 'inactive';
  $('record').disabled = busy || active;
  $('retrySave').disabled = busy || active;
  $('review').disabled = busy || active;
  $('lock').hidden = !busy && !active;
  $('pause').disabled = busy || !active;
  $('stop').disabled = busy || !active;
  $('mic').disabled = busy || active;
  $('cameraEnabled').disabled = busy || active;
  $('camera').disabled = busy || active || !$('cameraEnabled').checked;
  $('cameraResolution').disabled = busy || active || !$('cameraEnabled').checked;
  $('cameraAspect').disabled = !$('cameraEnabled').checked;
  $('cameraBehind').disabled = !$('cameraEnabled').checked;
  waveform.setOptions({interact: !busy && !active});
  $('playSelection').disabled = busy || active || !activeRegion;
  $('finish').disabled = busy || active || (mode === 'whole' ? !selected : !segmentState?.segments.filter(s => !s.archived).every(s => s.selected));
  $('mode').disabled = busy || active;
  document.querySelectorAll('#segmentNav button, #segmentManager button').forEach(b => b.disabled = b.dataset.edit ? busy : busy || active);
  // Draft text may be edited while recording; the take keeps its start snapshot.
  $('finish').textContent = mode === 'segments' ? '按段落顺序交接所选录音' : '使用选中版本，交给 Codex';
  document.querySelectorAll('#takes button').forEach(button => { button.disabled = busy || active || button.dataset.unavailable === 'true'; });
}
async function preview(take) {
  const response = await fetch(`/api/takes/${take.id}/audio`, {headers: {'X-Recorder-Token': token}});
  if (!response.ok) throw new Error('试听加载失败');
  const blob = await response.blob();
  if (playerURL) URL.revokeObjectURL(playerURL);
  playerURL = URL.createObjectURL(blob);
  $('player').pause();
  activeRegion = null; regions.clearRegions(); $('playSelection').disabled = true;
  $('selection').textContent = '拖动波形选择试听范围';
  $('waveform').dataset.ready = 'false';
  UI.setPreview(take);
  $('player').classList.toggle('audio-only', !take.video);
  $('player').src = playerURL;
  try {
    await waveform.loadBlob(blob);
    $('waveform').dataset.ready = 'true';
  } catch (error) { message(`波形加载失败，仍可用播放器试听：${error.message}`); }
  selected = take.id;
  document.querySelectorAll('[data-take]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.take === selected));
    button.classList.toggle('is-sel', button.dataset.take === selected);
    button.querySelector('.radio')?.classList.toggle('is-on', button.dataset.take === selected);
    const tag = button.querySelector('.tag');
    if (tag) tag.textContent = button.dataset.take === handed ? '已交接' : button.dataset.take === selected ? '已选中' : '完整';
  });
  controls();
}
async function refresh() {
  const state = await api('/api/state');
  segmentState = state;
  const live = state.segments.filter(s => !s.archived);
  if (!live.some(s => s.id === activeSegment)) activeSegment = live[0]?.id;
  const segment = live.find(s => s.id === activeSegment);
  const display = mode === 'segments' ? segment?.text || '' : state.script;
  if ($('scriptInner').dataset.source !== display) {
    UI.renderScript(display);
    $('scriptInner').dataset.source = display;
  }
  renderSegments(state);
  selected = mode === 'segments' ? segment?.selected : state.selected;
  handed = state.status === 'ready' && (state.mode || 'whole') === mode ? selected : null;
  sessionTakes = state.takes.map((take, index) => ({...take, n: index + 1,
    duration: take.id === takeId ? elapsed : undefined}));
  const handle = recover => async take => {
    busy = true; controls();
    try {
      if (recover) {
        await api(`/api/takes/${take.id}/finalize`, {chunks: take.chunks});
        await refresh(); savedPhase();
        message('已恢复保存部分。中断录音请试听确认，尾部可能缺失。');
      } else {
        if (mode === 'segments') await api('/api/segments/select', {segment: activeSegment, take: take.id});
        await preview(take); savedPhase(); UI.clearNotice();
        if (mode === 'segments') { segmentState = await api('/api/state'); renderSegments(segmentState); }
      }
    } catch (error) { message(error.message); }
    finally { busy = false; controls(); }
  };
  UI.renderTakes(sessionTakes.filter(t => mode === 'whole' ? !t.segment : t.segment === activeSegment), {selected, handed, locked: busy || !!(recorder && recorder.state !== 'inactive'),
    onPick: handle(false), onRecover: handle(true), onAbandon: async take => {
      busy = true; controls();
      try {
        await api(`/api/takes/${take.id}/abandon`, {});
        await refresh(); savedPhase();
        message('已放弃此版本，已保存的文件仍保留。可以改稿或重新录制。');
      } catch (error) { message(error.message); }
      finally { busy = false; controls(); }
    }});
  const current = sessionTakes.find(take => take.id === selected && take.complete);
  if (current) await preview(current);
  controls();
  return state;
}
async function microphones() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const previous = $('mic').value;
  $('mic').replaceChildren(new Option('系统默认麦克风', ''));
  devices.filter(device => device.kind === 'audioinput').forEach((device, index) => {
    $('mic').add(new Option(device.label || `麦克风 ${index + 1}`, device.deviceId));
  });
  $('mic').value = previous;
  if ($('mic').selectedIndex < 0) $('mic').value = '';
  const camera = $('camera').value;
  $('camera').replaceChildren(new Option('系统默认摄像头', ''));
  devices.filter(device => device.kind === 'videoinput').forEach((device, index) => {
    $('camera').add(new Option(device.label || `摄像头 ${index + 1}`, device.deviceId));
  });
  $('camera').value = camera;
  if ($('camera').selectedIndex < 0) $('camera').value = '';
}
// Continuity Camera and USB devices can appear after the page loads.
navigator.mediaDevices?.addEventListener?.('devicechange', () => { microphones().catch(() => {}); });
async function upload(index) {
  const item = chunks[index];
  if (item.saved) return;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await api(`/api/takes/${takeId}/chunks/${index}`, item.blob);
      item.saved = true; return;
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}
async function flushChunks() {
  // Preserve a contiguous prefix on disk, even when a request fails.
  while (nextUpload < chunks.length) {
    await upload(nextUpload);
    nextUpload++;
    if (UI.phase === 'saving') phase('saving');
    else if (recorder?.state === 'recording' || recorder?.state === 'paused') {
      phase(recorder.state === 'paused' ? 'paused' : 'recording');
      if ($('notice').dataset.upload === 'pending') { UI.clearNotice(); delete $('notice').dataset.upload; }
    }
  }
}
function release() {
  stream?.getTracks().forEach(track => track.stop());
  if (context) context.close().catch(() => {});
  analyser = null; context = null; UI.setLevel(0);
}
function stopCameraPreview() {
  cameraStream?.getTracks().forEach(track => track.stop());
  cameraStream = null;
  $('cameraActual').hidden = true;
  $('cameraPreview').srcObject = null;
  window.CameraMonitor.stop();
}
function interruptRecording() {
  if (!recorder || recorder.state === 'inactive') return false;
  captureWarning = '录制设备已断开，已保存的部分需要试听确认。请检查设备并重新录制。';
  if (recorder.state === 'recording') elapsed += performance.now() - started;
  busy = true; recorder.stop(); controls();
  phase('saving');
  message('录制设备已断开，正在保存已录部分。请检查设备并试听后重录。');
  return true;
}
const resolutionKey = 'narration-camera-resolution';
const RESOLUTIONS = {'2160': '4K', '1440': '1440p', '1080': '1080p', '720': '720p'};
function savedResolution() {
  try { return localStorage.getItem(resolutionKey) || 'max'; } catch (_) { return 'max'; }
}
async function openCamera(id, resolution) {
  // An ideal size above any webcam selects the camera's largest mode; aspectRatio keeps
  // square, portrait and 4:3 sensor modes from winning over an equally wide 16:9 one.
  const height = resolution === 'max' ? 4320 : Number(resolution);
  const open = frameRate => navigator.mediaDevices.getUserMedia({audio: false, video: {
    width: {ideal: Math.round(height * 16 / 9)}, height: {ideal: height}, aspectRatio: {ideal: 16 / 9},
    resizeMode: {ideal: 'none'}, frameRate, ...(id ? {deviceId: {exact: id}} : {})}});
  // Skip large modes that only run at a few frames per second, unless the camera has nothing faster.
  try { return await open({ideal: 30, min: 24}); }
  catch (error) {
    if (error.name !== 'OverconstrainedError' || error.constraint === 'deviceId') throw error;
    return open({ideal: 30});
  }
}
function showResolution(track) {
  const settings = track.getSettings();
  const widest = track.getCapabilities?.().width?.max || Math.max(settings.width, settings.height);
  const select = $('cameraResolution'), saved = savedResolution();
  select.replaceChildren(new Option('最高分辨率', 'max'));
  Object.entries(RESOLUTIONS).sort(([a], [b]) => b - a)
    .filter(([height]) => height * 16 / 9 < widest)
    .forEach(([height, label]) => select.add(new Option(label, height)));
  select.value = [...select.options].some(option => option.value === saved) ? saved : 'max';
  $('cameraActual').textContent = `${settings.width}×${settings.height} · ${Math.round(settings.frameRate)} 帧`;
  $('cameraActual').hidden = false;
}
function videoBitrate({width, height}) {
  // About 8 Mbps at 1080p; browser defaults stay near 2.5 Mbps whatever the frame size.
  return Math.round(Math.min(40e6, Math.max(4e6, width * height * 30 * .13)));
}
async function cameraPreview() {
  if (busy || (recorder && recorder.state !== 'inactive')) return;
  busy = true; controls();
  stopCameraPreview();
  try {
    if (!$('cameraEnabled').checked) return;
    const id = $('camera').value;
    const previewStream = await openCamera(id, savedResolution());
    cameraStream = previewStream;
    showResolution(previewStream.getVideoTracks()[0]);
    previewStream.getVideoTracks()[0].addEventListener('ended', () => {
      if (cameraStream !== previewStream) return;
      const interrupted = interruptRecording();
      stopCameraPreview(); $('cameraEnabled').checked = false; controls();
      if (!interrupted) message('摄像头已断开，请重新开启或选择其他设备。');
    }, {once: true});
    $('cameraPreview').srcObject = previewStream;
    window.CameraMonitor.show(true);
    await microphones(); UI.clearNotice();
  } catch (error) {
    stopCameraPreview(); $('cameraEnabled').checked = false;
    UI.showNotice({kind: 'error', title: '无法开启摄像头', detail: error.message});
  } finally { busy = false; controls(); }
}
$('cameraEnabled').addEventListener('change', cameraPreview);
$('camera').addEventListener('change', cameraPreview);
$('cameraResolution').addEventListener('change', () => {
  try { localStorage.setItem(resolutionKey, $('cameraResolution').value); } catch (_) { /* Storage may be disabled. */ }
  cameraPreview();
});
$('record').addEventListener('click', async () => {
  busy = true; captureWarning = null; $('player').pause(); controls();
  let startingTake = null;
  try {
    const mic = $('mic').value;
    const camera = $('cameraEnabled').checked;
    stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, ...(mic ? {deviceId: {exact: mic}} : {})}, video: false});
    if (camera) {
      const track = cameraStream?.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') throw new Error('请先开启摄像头预览，再开始录音。');
      stream = new MediaStream([...stream.getAudioTracks(), track.clone()]);
    }
    await microphones();
    const mime = (camera ? ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/mp4'] : ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']).find(type => MediaRecorder.isTypeSupported(type));
    if (!mime) throw new Error('此浏览器不支持可保存的录音格式，请使用 Chrome 或 Safari。');
    recorder = new MediaRecorder(stream, {mimeType: mime, ...(camera ? {videoBitsPerSecond: videoBitrate(stream.getVideoTracks()[0].getSettings())} : {})});
    context = new AudioContext();
    await context.resume();
    analyser = context.createAnalyser(); analyser.fftSize = 256;
    context.createMediaStreamSource(stream).connect(analyser);
    levelData = new Uint8Array(analyser.fftSize);
    const settings = stream.getAudioTracks()[0].getSettings();
    const capture = Object.fromEntries(['sampleRate', 'channelCount', 'echoCancellation', 'noiseSuppression', 'autoGainControl'].filter(key => key in settings).map(key => [key, settings[key]]));
    if (camera) Object.assign(capture, Object.fromEntries(['width', 'height', 'frameRate'].map(key => [key, stream.getVideoTracks()[0].getSettings()[key]])));
    const take = await api('/api/takes', {mime, capture, script: segmentState.script, ...(mode === 'segments' ? {segment: activeSegment, revision: segmentState.revision} : {})}); takeId = take.id; startingTake = take.id;
    chunks = []; nextUpload = 0; elapsed = 0; started = performance.now(); uploadQueue = Promise.resolve();
    recorder.addEventListener('dataavailable', event => {
      if (!event.data.size) return;
      chunks.push({blob: event.data, saved: false});
      uploadQueue = uploadQueue.then(flushChunks).catch(error => {
        $('notice').dataset.upload = 'pending';
        message(`暂未保存到本地服务：${error.message}。停止时将重试，请勿关闭页面。`);
      });
    });
    recorder.addEventListener('error', event => {
      phase('error', {error: 'mic'});
      message(`录音发生错误：${event.error?.message || '设备不可用'}。请保存或恢复已有录音。`);
    });
    recorder.addEventListener('stop', saveRecording, {once: true});
    stream.getTracks().forEach(track => track.addEventListener('ended', interruptRecording, {once: true}));
    if (stream.getTracks().some(track => track.readyState !== 'live') || (camera && !$('cameraEnabled').checked)) {
      throw new Error('录制设备已断开，请重新开启后再录音。');
    }
    recorder.start(2000);
    startingTake = null;
    $('fallback').hidden = true;
    phase('recording'); UI.clearNotice();
    await refresh();
  } catch (error) {
    release();
    if (startingTake) {
      try { await api(`/api/takes/${startingTake}/abandon`, {}); await refresh(); }
      catch (cleanup) { error = new Error(`${error.message}；空版本清理失败，请在版本菜单放弃后重试：${cleanup.message}`); }
    }
    if (error.status === 409) {
      await refresh(); savedPhase();
      UI.showNotice({kind: 'warn', title: '口播稿已更新', detail: '请确认新稿，再点击开始录音。'});
    } else { phase('error', {error: 'perm'}); UI.showNotice({kind: 'error', title: '无法开始录音', detail: error.message}); }
  }
  finally { busy = false; controls(); }
});
$('pause').addEventListener('click', () => {
  if (recorder.state === 'recording') {
    elapsed += performance.now() - started; recorder.pause();
    phase('paused');
  } else {
    started = performance.now(); recorder.resume();
    phase('recording');
  }
});
$('stop').addEventListener('click', () => {
  if (recorder.state === 'recording') elapsed += performance.now() - started;
  busy = true; recorder.stop(); controls(); scrollOn = false;
  UI.setScrolling(false); phase('saving'); UI.clearNotice();
});
async function saveRecording() {
  release();
  busy = true; controls();
  try {
    if (backupURL) URL.revokeObjectURL(backupURL);
    const blob = new Blob(chunks.map(item => item.blob), {type: recorder.mimeType});
    backupURL = URL.createObjectURL(blob);
    $('fallback').href = backupURL;
    $('fallback').download = `narration-${takeId}.${recorder.mimeType.includes('mp4') ? (recorder.mimeType.startsWith('video/') ? 'mp4' : 'm4a') : recorder.mimeType.includes('ogg') ? 'ogg' : 'webm'}`;
    $('fallback').hidden = true;
    await uploadQueue;
    await flushChunks();
    await api(`/api/takes/${takeId}/finalize`, {chunks: chunks.length});
    await refresh(); savedPhase(); UI.clearNotice();
    if (captureWarning) message(captureWarning);
  } catch (error) { phase('error', {error: 'save'}); UI.showNotice({kind: 'error', title: '自动保存失败', detail: `${error.message}。请先下载原始录音备份，保持页面开启后重试。`, fallback: true}); }
  finally { busy = false; controls(); }
}
$('retrySave').addEventListener('click', () => { phase('saving'); UI.clearNotice(); saveRecording(); });
$('finish').addEventListener('click', async () => {
  busy = true; controls();
  try { await api(mode === 'segments' ? '/api/segments/ready' : '/api/ready', mode === 'segments' ? {revision: segmentState.revision} : {take: selected}); UI.closeMenu(); UI.showNotice({kind: 'ok', title: '已交接', detail: '回到 Codex 聊天，发送「录好了，继续处理」。', copy: true, dismissable: true}); }
  catch (error) { message(error.message); }
  finally { busy = false; controls(); }
});
$('top').addEventListener('click', () => { $('script').scrollTop = 0; });
$('scroll').addEventListener('click', () => {
  scrollOn = !scrollOn; UI.setScrolling(scrollOn, Number($('speed').value));
});
function frame(now) {
  if (scrollOn && recorder?.state !== 'paused') {
    const movement = scrollCarry + Math.min(now - lastFrame, 100) / 1000 * Number($('speed').value);
    const pixels = Math.floor(movement);
    scrollCarry = movement - pixels;
    $('script').scrollTop += pixels;
    if ($('script').scrollTop + $('script').clientHeight >= $('script').scrollHeight - 1) { scrollOn = false; UI.setScrolling(false); }
  }
  lastFrame = now;
  if (analyser) {
    analyser.getByteTimeDomainData(levelData);
    UI.setLevel(Math.min(1, Math.sqrt(levelData.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0) / levelData.length) * 3));
  }
  const seconds = Math.floor((elapsed + (recorder?.state === 'recording' ? now - started : 0)) / 1000);
  $('timer').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  requestAnimationFrame(frame);
}
window.addEventListener('beforeunload', event => {
  if (busy || (recorder && recorder.state !== 'inactive')) { event.preventDefault(); event.returnValue = ''; }
});
(async () => {
  try {
    const state = await refresh();
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('当前页面无法访问麦克风，请用 Chrome 或 Safari 打开本地链接。');
    await microphones();
    savedPhase();
    if (state.takes.some(take => !take.complete && !take.abandoned)) UI.showNotice({kind: 'warn', title: '发现未完成的录音', detail: '可在菜单恢复已保存部分，恢复后请试听确认。', recover: true});
    controls(); requestAnimationFrame(frame);
  } catch (error) { $('record').disabled = true; UI.showNotice({kind: 'error', title: '无法准备录音', detail: error.message}); }
})();

// Follow draft changes in the existing tab, leaving active capture untouched.
let checkingDraft = false;
setInterval(async () => {
  if (checkingDraft || busy || (recorder && recorder.state !== 'inactive')) return;
  checkingDraft = true;
  try {
    const state = await api('/api/state');
    if (!busy && (!recorder || recorder.state === 'inactive') && (segmentState?.revision !== state.revision || segmentState?.script !== state.script)) {
      await refresh();
      $('script').scrollTop = 0;
      savedPhase(); controls();
    }
  } catch (_) { /* Keep the current draft visible during a service restart. */ }
  finally { checkingDraft = false; }
}, 2000);

$('mode').addEventListener('change', async () => {
  mode = $('mode').value; localStorage.setItem('narration-mode', mode);
  await refresh(); savedPhase();
});
function renderSegments(state) {
  const live = state.segments.filter(s => !s.archived);
  const nav = $('segmentNav'); nav.hidden = mode !== 'segments';
  nav.replaceChildren();
  if (mode !== 'segments') { $('segmentManager').replaceChildren(); return; }
  const current = live.find(s => s.id === activeSegment);
  const title = document.createElement('span');
  const take = state.takes.find(t => t.id === current?.selected);
  title.textContent = `第 ${live.indexOf(current) + 1} / ${live.length} 段 · ${take ? take.text !== current.text ? '稿件已修改 · 录音仍对应旧稿' : '已有所选录音' : '待录制'}`;
  nav.append(title);
  for (const [label, offset] of [['上一段', -1], ['下一段', 1]]) {
    const b = document.createElement('button'); b.className = 'btn btn-sm'; b.textContent = label;
    b.onclick = async () => { const next = live[live.indexOf(current) + offset]; if(next) {activeSegment = next.id; await refresh(); savedPhase(); $('script').scrollTop = 0;} };
    nav.append(b);
  }
  const box = $('segmentManager'); box.replaceChildren();
  const hint = document.createElement('p'); hint.className = 'hint';
  hint.textContent = '每段独立保存。编辑保留片段身份和原录音；删除的片段进入归档。录音中可保存文稿修改，当前录音保留开始时的文本。'; box.append(hint);
  const persist = async segments => {
    try { await api('/api/segments', {revision: state.revision, segments}); await refresh(); }
    catch(e) { message(e.message); }
  };
  const payload = () => live.map(s => ({id: s.id, text: s.text}));
  for (const [i, segment] of live.entries()) {
    const row = document.createElement('div'); row.className = 'segment-row';
    const heading = document.createElement('strong');
    const chosen = state.takes.find(t => t.id === segment.selected);
    const partial = state.takes.filter(t => t.segment === segment.id && !t.complete && !t.abandoned).length;
    heading.textContent = `${partial ? '有未完成录音可恢复 · ' : ''}${i + 1}. ${chosen ? chosen.text === segment.text ? '已录制' : '稿件已修改，保留旧录音' : '待录制'} · ${state.takes.filter(t => t.segment === segment.id).length} 个版本`; row.append(heading);
    const text = document.createElement('textarea'); text.value = segment.text; text.rows = 3; text.setAttribute('aria-label', `第 ${i+1} 段文稿`); row.append(text);
    const action = (label, fn, edit = false) => {const b = document.createElement('button'); b.className='btn btn-sm'; b.textContent=label; if(edit)b.dataset.edit='true'; b.onclick=fn; row.append(b);};
    action('保存文稿', () => {const list=payload(); list[i].text=text.value; persist(list);}, true);
    action('录制 / 版本', async () => {activeSegment=segment.id; await refresh(); savedPhase(); UI.closeMenu();});
    action('试听 / 版本', async () => {activeSegment=segment.id; await refresh(); savedPhase(); $('takesSec').scrollIntoView({block:'start'});});
    action('上移', () => {if(i){const list=payload(); [list[i-1],list[i]]=[list[i],list[i-1]]; persist(list);}});
    action('下移', () => {if(i<live.length-1){const list=payload(); [list[i+1],list[i]]=[list[i],list[i+1]]; persist(list);}});
    action('插入一段', () => {const list=payload(); list.splice(i+1,0,{text:'新段落'}); persist(list);});
    action('归档', () => persist(payload().filter(s => s.id !== segment.id)));
    if(chosen && chosen.text !== segment.text) { const snapshot=document.createElement('p'); snapshot.className='hint'; snapshot.textContent=`所选录音的原稿：${chosen.text}`; row.append(snapshot); }
    box.append(row);
  }
  for (const segment of state.segments.filter(s=>s.archived)) {
    const row=document.createElement('div'); row.className='segment-row'; row.textContent=`已归档：${segment.text} `;
    const restore=document.createElement('button'); restore.className='btn btn-sm'; restore.textContent='恢复片段及版本'; restore.onclick=()=>persist([...payload(),{id:segment.id,text:segment.text}]); row.append(restore); box.append(row);
  }
}
