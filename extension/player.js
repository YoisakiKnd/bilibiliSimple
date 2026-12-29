import {parseInput} from './bili.js';
import {listenInfo, Shuffle, step} from './listen.js';
import {ListenStream} from './listen-stream.js';
import {mountQueue, neighbors} from './queue.js';
import {embedded, syncAddress} from './navigation.js';
import {link, validId, original} from './catalog.js';
import {navigation, opts} from './shell.js';
import {icon} from './ui.js';

const $ = id => document.getElementById(id);
const audio = document.querySelector('audio');
const dialog = document.querySelector('dialog');
const session = navigator.mediaSession;
navigation({name:'listen'});
$('art').append(icon('listen'));
$('back').prepend(icon('play'));
$('open').prepend(icon('plus'));
$('original').onclick = () => {
  if (current) $('original').href = original({name:'watch',...current,t:position()});
};
// Only accept a toolbar handoff for this tab, or this page's own reload state.
const key = 'handoff:' + (await chrome.tabs.getCurrent()).id;
const pending = (await chrome.storage.session.get(key))[key];
if (pending) await chrome.storage.session.remove(key);
const params = new URLSearchParams(pending?.expires > Date.now() ? pending.params : history.state || '');
if (embedded && !params.has('id')) {
  const source = new URLSearchParams(location.hash.slice(1));
  if (validId(source.get('id'))) {
    for (const field of ['id','p','t','list']) if (source.has(field)) params.set(field,source.get(field));
  }
}
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
function clock(seconds) {
  const total = Math.floor(seconds);
  const pad = n => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  return (hours ? hours + ':' : '') + (hours ? pad(Math.floor(total / 60) % 60) : Math.floor(total / 60)) + ':' + pad(total % 60);
}

let current, info, request, stream, queue, start = 0, autoplay = true;
let lastSave = 0, shuffle = new Shuffle();
let sleepTimer, sleepAt = 0, remaining = 0, sleepExpired = false;
const position = () => stream?.position ?? start;
const privateMode = () => localStorage.privateMode === 'on' || opts.modules.recent === false;
function historyList() {
  try {
    const entries = JSON.parse(localStorage.historyList || '[]');
    return Array.isArray(entries) ? entries.filter(v => validId(v?.id)) : [];
  } catch { return []; }
}
function save() {
  if (!stream?.ready || !audio.duration) return;
  lastSave = Date.now();
  if (privateMode()) return;
  const {id, p} = current;
  const entry = {id, p, t:audio.ended ? 0 : audio.currentTime, title:$('title').textContent, at:lastSave, duration:audio.duration};
  try {
    localStorage.historyList = JSON.stringify([entry, ...historyList().filter(x => x.id !== id)].slice(0, 30));
  } catch { $('privacy').textContent = '本机空间不足，无法保存进度'; }
}
function privacy() {
  $('privacy').textContent = privateMode() ? '当前不保存收听进度' : '进度仅保存在本机 · 不同步到 B 站';
}
privacy();
window.addEventListener('storage',e => { if (!e.key || e.key === 'privateMode') privacy(); });
window.addEventListener('pagehide',e => {
  save();
  if (e.persisted) pause();
  else request?.abort();
});
document.addEventListener('visibilitychange', () => { save(); updateTime(); });

function mediaPosition() {
  if (!session?.setPositionState) return;
  if (!stream?.ready || !Number.isFinite(audio.duration)) return session.setPositionState();
  session.setPositionState({duration:audio.duration, playbackRate:audio.playbackRate,
    position:clamp(position(),0,audio.duration)});
}
function status(label, notice = '', retry = false) {
  const ready = !!stream?.ready;
  const playing = ready && !audio.paused;
  $('notice').textContent = sleepExpired ? '定时已到，已暂停播放' : notice;
  $('badge').textContent = label;
  $('retry').hidden = !retry;
  $('seek').disabled = $('play').disabled = $('rewind').disabled = $('forward').disabled = !ready;
  $('play').classList.toggle('playing',playing);
  $('play').ariaLabel = playing ? '暂停' : '播放';
  if (session) session.playbackState = playing ? 'playing' : 'paused';
  mediaPosition();
}
function quality(tracks, actual) {
  const picker = $('quality');
  picker.replaceChildren(new Option('自动音质','auto'), ...tracks.map(v => new Option(v.label,v.id)));
  picker.value = tracks.some(v => v.id === localStorage.audioQuality) ? localStorage.audioQuality : 'auto';
  picker.disabled = !tracks.length;
  $('format').textContent = actual ? actual.label === 'AAC' ? 'AAC' : 'AAC · ' + actual.label : '';
}
function loaded() {
  checkSleep();
  $('seek').max = Math.ceil(audio.duration);
  $('duration').textContent = clock(audio.duration);
  updateTime();
  status('准备就绪');
}
function sync() {
  history.replaceState(current, '', 'player.html');
  syncAddress(link('watch',current),true,true);
}
function collection() {
  $('season').hidden = !!queue || !info?.episodes.length;
  if ($('season').hidden) return;
  $('seasonTitle').textContent = '合集 · ' + (info.season || info.title);
  $('collection').replaceChildren(...info.episodes.map((v,i) => new Option((i+1) + ' · ' + v.title,v.id)));
  $('collection').value = current.id;
}
function controls() {
  if (!info) { $('prev').disabled = $('next').disabled = true; return; }
  const list = queue ? queue.current : neighbors(info.episodes,current.id,'newest');
  const wrap = ['repeat','shuffle'].includes($('mode').value) && (list?.total > 1 || info.pages.length > 1);
  $('prev').disabled = !wrap && current.p <= 1 && !list?.prev;
  $('next').disabled = !wrap && current.p >= info.pages.length && !list?.next;
}

function openVideo({id, p=1, t, list}, reuse = false) {
  if (!validId(id)) return;
  save();
  request?.abort();
  request = new AbortController();
  const {signal} = request;
  stream = null;
  autoplay = true;
  sleepExpired = false;
  if (!reuse) info = null;
  const previous = !privateMode() && historyList().find(x => x.id === id);
  const at = t ?? (previous?.p === p ? previous.t : 0);
  start = Number.isFinite(at) ? Math.max(0,at) : 0;
  current = {id,p};
  $('original').href = original({name:'watch',...current});
  if (opts.modules.queue === false && !list?.endsWith(':batch')) list = null;
  queue = mountQueue($('queue'),id,list,item => openVideo(item),() => {
    queue = null;
    shuffle = new Shuffle();
    delete current.list;
    sync();
    collection();
    controls();
  },signal,controls);
  if (queue) current.list = queue.order;
  sync();
  $('welcome').hidden = $('picker').hidden = $('season').hidden = true;
  $('panel').hidden = $('back').hidden = false;
  $('author').textContent = '';
  $('title').textContent = '正在获取音轨…';
  $('now').textContent = clock(start);
  $('duration').textContent = '--:--';
  setRange($('seek'),0);
  quality([]);
  status('连接中');
  controls();
  loadInfo(signal);
}

async function loadInfo(signal) {
  const {id,p} = current;
  try {
    if (!info) {
      const data = await listenInfo(id,AbortSignal.any([signal,AbortSignal.timeout(15000)]));
      if (signal.aborted) return;
      info = data;
      $('parts').replaceChildren();
      if (info.pages.length > 1) {
        const options = document.createDocumentFragment();
        info.pages.forEach(({part},i) => options.append(new Option('P' + (i+1) + ' · ' + part,i+1)));
        $('parts').append(options);
      }
    }
    const page = info.pages[p-1];
    if (!page) throw new Error('该分 P 不存在，请检查视频链接');
    const series = info.pages.length > 1;
    $('picker').hidden = !series;
    $('partNumber').textContent = '分 P · ' + p + ' / ' + info.pages.length;
    $('parts').value = p;
    controls();
    collection();
    $('author').textContent = series ? info.author + ' · ' + info.title : info.author;
    const title = series && page.part ? page.part : info.title;
    $('title').textContent = title;
    $('title').title = info.title;
    document.title = title + ' · 只听 · 轻站';
    if (session) session.metadata = new MediaMetadata({title, artist:info.author, album:info.title});
    stream = new ListenStream(audio,{bvid:info.id,cid:page.cid,at:start,autoplay,signal,status,quality,loaded});
    stream.connect();
  } catch (error) {
    if (signal.aborted) return;
    const network = error.message === 'Failed to fetch' || error.name === 'TimeoutError';
    if (network) window.addEventListener('online',retry,{once:true,signal});
    status('未能播放',network ? '无法连接 B 站，请检查网络后重试' : error.message,true);
  }
}
function retry() {
  if (!stream) {
    window.removeEventListener('online',retry);
    status('重新连接中');
    info = null;
    return loadInfo(request.signal);
  }
  stream.failures = 0;
  stream.connect();
}
function play() {
  if (!current || checkSleep()) return;
  sleepExpired = false;
  autoplay = true;
  if (audio.paused) stream?.play();
}
function pause() {
  autoplay = false;
  stream?.pause();
}
function toggle() { if (stream?.ready) audio.paused ? play() : pause(); }
function seek(seconds) {
  if (!stream?.ready || !Number.isFinite(seconds)) return;
  audio.currentTime = clamp(seconds,0,audio.duration);
  updateTime();
}
function skip(seconds) { seek(audio.currentTime + seconds); }
function move(direction) {
  if (!info) return false;
  const items = queue ? queue.items() : info.episodes;
  if (queue && !items.length) return false;
  const next = step(current,info.pages.length,items,direction,$('mode').value,shuffle);
  if (!next) return false;
  if (next.id === current.id && next.p === current.p && stream?.ready) {
    seek(0);
    play();
    return true;
  }
  openVideo({...next,t:0,list:queue?.order},next.id === current.id);
  return true;
}
function setRange(input, value) {
  input.value = value;
  input.style.setProperty('--fill', input.value * 100 / input.max + '%');
}
function updateTime() {
  if (!stream?.ready || document.hidden) return;
  $('now').textContent = clock(audio.currentTime);
  setRange($('seek'), Math.floor(audio.currentTime));
}
audio.ontimeupdate = () => {
  if (!stream?.ready) return;
  if (sleepAt) checkSleep();
  if (Date.now()-lastSave > 15000) save();
  if (!document.hidden && Math.floor(audio.currentTime) !== Number($('seek').value)) updateTime();
};
audio.onpause = save;
audio.onseeked = () => { mediaPosition(); if (audio.paused) save(); };
audio.onratechange = mediaPosition;
audio.onended = () => {
  if (!stream?.ready || sleepExpired || checkSleep()) return;
  save();
  if (remaining && --remaining === 0) return expire();
  sleepHint();
  const mode = $('mode').value;
  if (mode === 'loop') { seek(0); play(); return; }
  if (mode !== 'stop' && move(1)) return;
  if (remaining) clearSleep();
  status(mode === 'stop' ? '已听完' : queue ? '清单已听完' : info.episodes.length ? '合集已听完' : '已听完');
};
$('seek').oninput = e => seek(Number(e.target.value));
$('rewind').onclick = () => skip(-15);
$('forward').onclick = () => skip(15);
$('play').onclick = toggle;
$('next').onclick = () => move(1);
$('prev').onclick = () => move(-1);
$('parts').onchange = e => openVideo({...current,p:Number(e.target.value),t:0},true);
$('collection').onchange = e => openVideo({id:e.target.value,t:0});
$('quality').onchange = e => {
  localStorage.audioQuality = e.target.value;
  stream.failures = 0;
  stream.select();
};
$('retry').onclick = retry;
$('back').onclick = async () => {
  const t = position();
  pause();
  if (embedded) {
    const {takeover = {}} = await chrome.storage.local.get('takeover');
    if (takeover.watch === false) top.location.href = original({name:'watch',...current,t});
    else location.replace('app.html' + link('watch',{...current,t}));
    return;
  }
  if (queue) location.replace('app.html' + link('watch',{...current,t}));
  else location.replace('https://www.bilibili.com/video/' + current.id + '/?p=' + current.p + '&t=' + Math.floor(t));
};

// The wall-clock deadline is also checked from timeupdate: hidden tabs may
// throttle timers. Chapter deadlines count real ended events, not reconnects.
function clearSleep() {
  clearTimeout(sleepTimer);
  sleepAt = remaining = 0;
  $('sleep').value = '0';
  $('more').hidden = true;
  $('sleepHint').textContent = '';
}
function expire() {
  clearSleep();
  sleepExpired = true;
  pause();
  $('notice').textContent = '定时已到，已暂停播放';
}
function checkSleep() {
  if (!sleepAt || Date.now() < sleepAt) return false;
  expire();
  return true;
}
function sleepHint() {
  if (remaining === 1) {
    $('sleep').value = 'end';
    $('more').hidden = true;
  } else if (remaining > 1) $('sleepCount').value = remaining-1;
  $('sleepHint').textContent = remaining ? (remaining > 1 ? '含本集，听完 ' + remaining + ' 集后暂停' : '本集结束后暂停')
    : sleepAt ? new Date(sleepAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}) + ' 暂停播放' : '';
}
function setSleep() {
  clearTimeout(sleepTimer);
  if (sleepExpired) $('notice').textContent = '';
  sleepExpired = false;
  const value = $('sleep').value;
  $('more').hidden = value !== 'more';
  const count = clamp(Math.floor(Number($('sleepCount').value)),1,99);
  $('sleepCount').value = count;
  remaining = value === 'end' ? 1 : value === 'more' ? count + 1 : 0;
  if (remaining > 1 && $('mode').value === 'stop') $('mode').value = 'next';
  sleepAt = Number(value) > 0 ? Date.now() + Number(value)*60000 : 0;
  if (sleepAt) sleepTimer = setTimeout(checkSleep,Number(value)*60000);
  sleepHint();
}
$('sleep').onchange = $('sleepCount').onchange = setSleep;
$('mode').value = params.has('list') && !['repeat','shuffle'].includes(localStorage.mode) ? 'next' : localStorage.mode || 'next';
if (!$('mode').value) $('mode').value = 'next';
$('mode').onchange = e => { localStorage.mode = e.target.value; shuffle = new Shuffle(); controls(); };
const speed = clamp(Number(params.get('rate') || localStorage.speed) || 1,0.5,3);
const rates = new Set([0.5,0.75,1,1.25,1.5,1.75,2,2.5,3,speed]);
for (const rate of [...rates].sort((a,b) => a - b)) $('speed').add(new Option(rate + '×', rate));
$('speed').value = speed;
audio.defaultPlaybackRate = speed;
if (params.has('rate')) localStorage.speed = speed;
$('speed').onchange = e => {
  audio.defaultPlaybackRate = audio.playbackRate = Number(e.target.value);
  localStorage.speed = e.target.value;
};
let previousVolume = 0.7;
function volume(v) {
  audio.volume = Number.isFinite(v) ? clamp(v,0,1) : previousVolume;
  if (audio.volume) previousVolume = audio.volume;
  setRange($('volume'), Math.round(audio.volume * 100));
  $('percent').textContent = $('volume').value + '%';
  $('mute').classList.toggle('muted', !audio.volume);
}
volume(Number(params.get('volume') ?? localStorage.volume ?? 0.7));
if (params.has('volume')) localStorage.volume = audio.volume;
$('volume').oninput = e => { volume(e.target.value / 100); localStorage.volume = audio.volume; };
$('mute').onclick = () => {
  volume(audio.volume ? 0 : previousVolume);
  localStorage.volume = audio.volume;
};

for (const [action, handler] of Object.entries({
  play, pause, stop:pause, seekbackward:e => skip(-(e.seekOffset || 15)), seekforward:e => skip(e.seekOffset || 15),
  seekto:e => seek(e.seekTime), previoustrack:() => move(-1), nexttrack:() => move(1)
})) {
  try { session?.setActionHandler(action,handler); } catch { /* unsupported OS action */ }
}
document.addEventListener('keydown',event => {
  if (event.defaultPrevented || dialog.open || !stream?.ready || event.altKey || event.metaKey || event.ctrlKey ||
      event.target.isContentEditable || event.target.closest('select,input,textarea') ||
      (event.code === 'Space' && event.target.closest('button,a'))) return;
  const handler = {Space:toggle, ArrowLeft:() => event.shiftKey ? move(-1) : skip(-15),
    ArrowRight:() => event.shiftKey ? move(1) : skip(15)}[event.code];
  if (handler) { event.preventDefault(); handler(); }
});
$('open').onclick = $('start').onclick = () => { $('error').textContent = ''; dialog.showModal(); };
$('cancel').onclick = () => dialog.close();
dialog.querySelector('form').onsubmit = event => {
  event.preventDefault();
  try {
    const video = parseInput($('link').value);
    dialog.close();
    $('link').value = '';
    shuffle = new Shuffle();
    openVideo({...video,t:video.t || undefined});
  } catch (error) { $('error').textContent = error.message; }
};
if (validId(params.get('id'))) {
  openVideo({id:params.get('id'), p:Number(params.get('p')) || 1, list:params.get('list'),
    t:params.has('t') ? Number(params.get('t')) : undefined});
} else {
  $('welcome').hidden = false;
  const last = !privateMode() && historyList()[0];
  if (last) {
    $('resume').hidden = false;
    $('resume').textContent = '继续听 · ' + last.title + '  ' + clock(last.t);
    $('resume').onclick = () => openVideo(last);
  }
}
