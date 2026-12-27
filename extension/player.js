import { parseInput, videoInfo, audioSources } from './bili.js';
import { mountQueue } from './queue.js';
import {embedded, syncAddress} from './navigation.js';
import {link, validId, original} from './catalog.js';
import {navigation} from './shell.js';
import {icon} from './ui.js';

const $ = id => document.getElementById(id);
const audio = document.querySelector('audio');
const dialog = document.querySelector('dialog');
navigation({name:'listen'});
$('art').append(icon('listen'));
$('back').prepend(icon('play'));
$('open').prepend(icon('plus'));
$('original').onclick = () => {
  if (current) $('original').href = original({name:'watch',...current,t:ready ? audio.currentTime : position});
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

let current, info, request, sources, queue, position = 0, ready = false;
let lastSave = 0, sleepTimer, sleepAt = 0, sleepExpired = false;
const historyList = () => JSON.parse(localStorage.historyList || '[]');
function save() {
  if (!ready || !info || !audio.duration) return;
  lastSave = Date.now();
  const {id, p} = current;
  const entry = {id, p, t: audio.ended ? 0 : audio.currentTime, title: $('title').textContent};
  localStorage.historyList = JSON.stringify([entry, ...historyList().filter(x => x.id !== id)].slice(0, 30));
}
window.addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { save(); updateTime(); });

function showError(message) {
  $('notice').textContent = message;
  $('badge').textContent = '未能播放';
  $('retry').hidden = false;
  $('play').disabled = true;
}

async function openVideo({id, p, t, list}, reuse = false) {
  save();
  request?.abort();
  request = new AbortController();
  const {signal} = request;
  ready = false;
  audio.onloadedmetadata = audio.onerror = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  const previous = historyList().find(x => x.id === id);
  position = Math.max(0, t ?? (previous?.p === p ? previous.t : 0));
  current = {id, p};
  $('original').href = original({name:'watch',...current});
  queue = mountQueue($('queue'), id, list, item => openVideo(item), () => {
    queue = null;
    delete current.list;
    history.replaceState(current, '', 'player.html');
    syncAddress(link('watch',current), true, true);
  }, signal);
  if (queue) current.list = queue.order;
  history.replaceState(current, '', 'player.html');
  syncAddress(link('watch',current), true, true);
  $('welcome').hidden = $('retry').hidden = $('picker').hidden = true;
  $('play').classList.remove('playing');
  $('play').ariaLabel = '播放';
  $('panel').hidden = $('back').hidden = false;
  $('play').disabled = $('seek').disabled = $('prev').disabled = $('next').disabled = true;
  $('author').textContent = $('notice').textContent = '';
  $('title').textContent = '正在获取音轨…';
  $('badge').textContent = '连接中';
  $('now').textContent = clock(position);
  $('duration').textContent = '--:--';
  setRange($('seek'), 0);
  if (!reuse) info = null;
  try {
    if (!info) {
      const data = await videoInfo(id, signal);
      if (signal.aborted) return;
      info = data;
      $('parts').replaceChildren();
      if (info.pages.length > 1) {
        const list = document.createDocumentFragment();
        info.pages.forEach(({part}, i) => list.append(new Option('P' + (i + 1) + ' · ' + part, i + 1)));
        $('parts').append(list);
      }
    }
    const page = info.pages[p - 1];
    if (!page) throw new Error('该分 P 不存在，请检查视频链接');
    const series = info.pages.length > 1;
    $('picker').hidden = !series;
    $('partNumber').textContent = '分 P · ' + p + ' / ' + info.pages.length;
    $('parts').value = p;
    $('prev').disabled = p === 1;
    $('next').disabled = p === info.pages.length;
    $('author').textContent = info.author;
    const title = series && page.part ? page.part : info.title;
    $('title').textContent = title;
    $('title').title = info.title;
    document.title = title + ' · 只听 · 轻站';
    navigator.mediaSession.metadata = new MediaMetadata({title, artist: info.author, album: info.title});
    const urls = await audioSources(info.id, page.cid, signal);
    if (signal.aborted) return;
    sources = urls;
    loadSource();
  } catch (error) {
    if (!signal.aborted) showError(error.message === 'Failed to fetch' ? '无法连接 B 站，请检查网络后重试' : error.message);
  }
}

function loadSource() {
  if (!sources.length) return showError('音轨暂时不可用，请重试或返回原视频');
  audio.onerror = () => {
    if (ready) position = audio.currentTime;
    ready = false;
    loadSource();
  };
  audio.onloadedmetadata = () => {
    ready = true;
    $('seek').disabled = $('play').disabled = false;
    $('seek').max = Math.ceil(audio.duration);
    $('duration').textContent = clock(audio.duration);
    audio.currentTime = position < audio.duration ? position : 0;
    updateTime();
  };
  audio.src = sources.shift();
  audio.playbackRate = Number($('speed').value);
  if (!sleepExpired) play();
}

async function play() {
  if (checkSleep()) return;
  sleepExpired = false;
  try {
    await audio.play();
  } catch (error) {
    if (error.name === 'NotAllowedError') {
      $('badge').textContent = '等待播放';
      $('notice').textContent = '请点击播放按钮开始收听';
    }
    // Media errors are handled by onerror; switching tracks aborts play().
  }
}
function toggle() { if (ready) audio.paused ? play() : audio.pause(); }
function skip(seconds) {
  if (ready) audio.currentTime = clamp(audio.currentTime + seconds, 0, audio.duration);
}
function move(p) {
  if (info?.pages[p - 1]) openVideo({...current, p, t: 0}, true);
}
function setRange(input, value) {
  input.value = value;
  input.style.setProperty('--fill', input.value * 100 / input.max + '%');
}
function updateTime() {
  if (!ready || document.hidden) return;
  $('now').textContent = clock(audio.currentTime);
  setRange($('seek'), Math.floor(audio.currentTime));
}
audio.ontimeupdate = () => {
  if (!ready) return;
  if (sleepAt) checkSleep();
  if (Date.now() - lastSave > 15000) save();
  if (!document.hidden && Math.floor(audio.currentTime) !== Number($('seek').value)) updateTime();
};
audio.onplaying = () => {
  $('notice').textContent = '';
  $('badge').textContent = '纯音频 · 播放中';
  $('play').classList.add('playing');
  $('play').ariaLabel = '暂停';
};
audio.onpause = () => {
  save();
  $('play').classList.remove('playing');
  $('play').ariaLabel = '播放';
  if (ready) $('badge').textContent = '已暂停';
};
audio.onended = () => {
  if (!ready || sleepExpired || checkSleep()) return;
  if ($('mode').value === 'loop') { audio.currentTime = 0; play(); }
  else if ($('mode').value === 'next') {
    if (current.p < info.pages.length) return move(current.p + 1);
    if (queue?.move('next')) return;
    $('badge').textContent = queue ? '清单已听完' : '已听完';
  } else $('badge').textContent = '已听完';
};
$('seek').oninput = e => { audio.currentTime = Number(e.target.value); updateTime(); };
$('rewind').onclick = () => skip(-15);
$('forward').onclick = () => skip(15);
$('play').onclick = toggle;
$('next').onclick = () => move(current.p + 1);
$('prev').onclick = () => move(current.p - 1);
$('parts').onchange = e => move(Number(e.target.value));
$('retry').onclick = () => openVideo({...current, t: position});
$('back').onclick = async () => {
  const t = Math.floor(ready ? audio.currentTime : position);
  if (embedded) {
    const {takeover = {}} = await chrome.storage.local.get('takeover');
    if (takeover.watch === false) top.location.href = original({name:'watch',...current,t});
    else location.replace('app.html' + link('watch',{...current,t}));
    return;
  }
  if (queue) {
    location.replace('app.html#watch?' + new URLSearchParams({...current,t}));
    return;
  }
  location.replace('https://www.bilibili.com/video/' + current.id + '/?p=' + current.p + '&t=' + t);
};

function checkSleep() {
  if (!sleepAt || Date.now() < sleepAt) return false;
  sleepAt = 0;
  sleepExpired = true;
  $('sleep').value = '0';
  audio.pause();
  $('notice').textContent = '定时已到，已暂停播放';
  return true;
}
$('sleep').onchange = e => {
  clearTimeout(sleepTimer);
  sleepExpired = false;
  const minutes = Number(e.target.value);
  sleepAt = minutes ? Date.now() + minutes * 60000 : 0;
  if (sleepAt) sleepTimer = setTimeout(checkSleep, minutes * 60000);
};
$('mode').value = params.has('list') ? 'next' : localStorage.mode || 'next';
$('mode').onchange = e => { localStorage.mode = e.target.value; };
const speed = clamp(Number(params.get('rate') || localStorage.speed) || 1, 0.5, 3);
const rates = new Set([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, speed]);
for (const rate of [...rates].sort((a,b) => a - b)) $('speed').add(new Option(rate + '×', rate));
$('speed').value = speed;
if (params.has('rate')) localStorage.speed = speed;
$('speed').onchange = e => { audio.playbackRate = Number(e.target.value); localStorage.speed = e.target.value; };
let previousVolume = 0.7;
function volume(v) {
  audio.volume = clamp(v, 0, 1);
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
  play, pause: () => audio.pause(), seekbackward: () => skip(-15), seekforward: () => skip(15),
  seekto: e => { if (ready) audio.currentTime = e.seekTime; },
  previoustrack: () => $('prev').disabled ? queue?.move('prev') : $('prev').click(),
  nexttrack: () => $('next').disabled ? queue?.move('next') : $('next').click()
})) navigator.mediaSession.setActionHandler(action, handler);
document.onkeydown = event => {
  if (dialog.open || !ready || event.altKey || event.metaKey || event.ctrlKey || event.target.matches('select,input')) return;
  const handler = {Space: toggle, ArrowLeft: () => skip(-15), ArrowRight: () => skip(15)}[event.code];
  if (handler) { event.preventDefault(); handler(); }
};
$('open').onclick = $('start').onclick = () => { $('error').textContent = ''; dialog.showModal(); };
$('cancel').onclick = () => dialog.close();
dialog.querySelector('form').onsubmit = event => {
  event.preventDefault();
  try {
    const video = parseInput($('link').value);
    dialog.close();
    $('link').value = '';
    openVideo({...video, t: video.t || undefined});
  } catch (error) { $('error').textContent = error.message; }
};
if (params.has('id')) {
  openVideo({ id: params.get('id'), p: Number(params.get('p')) || 1, list: params.get('list'),
    t: params.has('t') ? Number(params.get('t')) : undefined });
} else {
  $('welcome').hidden = false;
  const last = historyList()[0];
  if (last) {
    $('resume').hidden = false;
    $('resume').textContent = '继续听 · ' + last.title + '  ' + clock(last.t);
    $('resume').onclick = () => openVideo(last);
  }
}
