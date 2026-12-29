import {cover, link, original} from './catalog.js';
import {setLink} from './navigation.js';

export const $ = selector => document.querySelector(selector);
export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
export function anchor(label, href, cls) {
  const a = el('a', cls, label);
  setLink(a, href);
  return a;
}
export function button(label, fn, cls) {
  const b = el('button', cls, label);
  b.onclick = fn;
  return b;
}
const paths = {
  more:'M5 12h.01M12 12h.01M19 12h.01',
  copy:'M9 9h12v12H9z M15 6V3H3v12h3',
  block:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M6 6l12 12',
  plus:'M12 5v14M5 12h14',
  danmaku:'M3 5h18v13h-9l-4 3v-3H3z M7 10h4m3 0h3M7 14h8',
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  wide:'M2 5h20v14H2z',
  shrink:'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5',
  home:'M3 10 12 3l9 7v10H3z M9 20v-7h6v7',
  live:'M5 6h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V8q0-2 2-2Z M8 2l4 4 4-4 M10 10l5 3-5 3Z',
  hot:'M13 2C16 9 5 9 7 15c-2-1-2-3-2-4-5 11 12 15 15 5 1-4-2-9-7-14Z M12 21c-3-2-1-5 1-7 3 4 2 6-1 7Z',
  following:'M4 10c6 0 10 4 10 10M4 4c9 0 16 7 16 16M7 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  later:'M21 12a9 9 0 1 1-9-9M12 7v6l3 2M19 2v6m-3-3h6',
  recent:'M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v6l4 2',
  fav:'M12 3l3 6 6.5 1-4.7 4.6L18 21l-6-3.1L6 21l1.2-6.4L2.5 10 9 9z',
  queue:'M5 4h14v17l-7-5-7 5z', add:'M5 4h14v17l-7-5-7 5zM9 10h6m-3-3v6',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  settings:'M3 7h5m4 0h9M3 17h10m4 0h4M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m5 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  external:'M7 17 18 6M8 6h10v10', refresh:'M4 10a8 8 0 0 1 14-3l2 2m0-5v5h-5M20 14a8 8 0 0 1-14 3l-2-2m0 5v-5h5',
  listen:'M3 16v-4a9 9 0 0 1 18 0v4M3 14h4v7H3zm14 0h4v7h-4z',
  user:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0Z',
  play:'M4 5h16v14H4z M10 9l5 3-5 3Z',
  left:'m15 6-6 6 6 6', right:'m9 6 6 6-6 6'
};
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', paths[name]);
  svg.append(p);
  return svg;
}
let toastId;
export function toast(message) {
  const box = $('#toast');
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastId);
  toastId = setTimeout(() => {box.hidden = true;}, 2400);
}
export function time(n) {
  const minutes = Math.floor(n/60);
  return (minutes >= 60 ? Math.floor(minutes/60) + ':' : '') + String(minutes%60).padStart(2, '0') + ':' + String(Math.floor(n%60)).padStart(2, '0');
}
export function count(n) {
  if (n >= 1e8) return +(n / 1e8).toFixed(1) + '亿';
  if (n >= 1e4) return +(n / 1e4).toFixed(1) + '万';
  return String(n);
}
export const readList = key => JSON.parse(localStorage[key] || '[]');
// A synchronous grid render reads each list once. Drop references before
// the next task so another tab's edits and playback progress stay current.
const snapshots = new Map();
function lookup(key, id) {
  if (!snapshots.has(key)) {
    if (!snapshots.size) queueMicrotask(()=>snapshots.clear());
    const entries = new Map();
    try {
      for (const item of readList(key)) if (item?.id) entries.set(item.id,item);
    } catch { /* A broken local list must not suppress public cards. */ }
    snapshots.set(key,entries);
  }
  return snapshots.get(key).get(id);
}
export function remember(key, video) {
  if (key === 'recent') {
    if (localStorage.privateMode === 'on') return;
    video = {...video,at:Date.now()};
  }
  const next = readList(key).filter(v => v.id !== video.id);
  localStorage[key] = JSON.stringify([video, ...next].slice(0, key === 'queue' ? 300 : 80));
  snapshots.delete(key);
}
export function saveButton(video, full, onRemove) {
  const btn = button('', () => {
    let isSaved;
    try {
      const list = readList('queue');
      isSaved = list.some(x => x.id === video.id);
      if (!isSaved && list.length >= 300) return toast('默认清单已满，请先移除一些视频');
      localStorage.queue = JSON.stringify(isSaved ? list.filter(x => x.id !== video.id) : [video,...list]);
      snapshots.delete('queue');
    } catch { return toast('无法更新本地清单，请检查可用空间或清单数据'); }
    if (isSaved) onRemove?.();
    update(!isSaved);
    toast(isSaved ? '已从本地清单移除' : '已加入本地清单');
  }, full ? 'pill' : 'save');
  function update(saved) {
    btn.title = saved ? '从本地清单移除' : '加入本地清单';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-pressed', saved);
    btn.replaceChildren(icon(saved ? 'queue' : 'add'));
    if (full) btn.append(saved ? '已加入' : '存入清单');
  }
  update(!!lookup('queue',video.id));
  return btn;
}
function published(seconds) {
  const date = new Date(seconds*1000);
  const elapsed = (Date.now()-date)/1000;
  if (!Number.isFinite(elapsed)) return '';
  if (elapsed >= 0 && elapsed < 60) return '刚刚';
  if (elapsed >= 0 && elapsed < 3600) return Math.floor(elapsed/60)+' 分钟前';
  if (elapsed >= 0 && elapsed < 86400) return Math.floor(elapsed/3600)+' 小时前';
  const year = date.getFullYear();
  return (year === new Date().getFullYear() ? '' : year+'-') + (date.getMonth()+1)+'-'+date.getDate();
}
export function card(v, opts, onRemove) {
  const box = el('article', 'card video-card');
  const recent = !v.cloud && opts.modules.recent !== false && localStorage.privateMode !== 'on' && lookup('recent',v.id);
  const last = recent && (!v.p || v.p === (recent.p || 1)) ? recent : v;
  const watch = {id:v.id, p:v.p || last.p || 1};
  if (v.t != null) watch.t = Math.max(0,Math.floor(v.t));
  if (v.cloud) watch.resume = 'cloud';
  const href = opts.takeover.watch === false ? original({...watch, name:'watch'}) : link('watch', watch);
  const a = anchor('', href);
  a.title = v.title;
  const thumb = el('div','thumb');
  const src = cover(v.pic);
  if (src) {
    const img = el('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = src;
    thumb.append(img);
  }
  const stats = el('div','video-stats');
  for (const [name,label,n] of [['play','播放',v.views],['danmaku','弹幕',v.danmaku]]) {
    if (n == null || n === -1) continue;
    const stat = el('span','',count(n));
    stat.title = stat.ariaLabel = n + ' ' + label;
    stat.prepend(icon(name));
    stats.append(stat);
  }
  if (stats.childElementCount) thumb.append(stats);
  if (v.duration > 0) thumb.append(el('span','duration',time(v.duration)));
  const duration = last.duration || v.duration;
  const complete = last.complete || (duration > 0 && last.t >= duration);
  if (complete || last.t > 0 || recent === last) {
    const prefix = watch.p > 1 ? 'P' + watch.p + ' · ' : '';
    const status = complete ? '已看完' : last.t > 0 ? '上次 ' + time(last.t) : '已看';
    thumb.append(el('span','watched',prefix + status));
  }
  if (complete || (last.t > 0 && duration > 0)) {
    const bar = el('div', 'progress');
    bar.style.width = (complete ? 100 : last.t / duration * 100) + '%';
    thumb.append(bar);
  }
  const details = el('div', 'meta');
  if (v.author) {
    const author = /^[1-9]\d{0,19}$/.test(v.mid) ? anchor(v.author,link('space',{mid:v.mid}),'author') : el('span','author',v.author);
    author.title = v.author;
    details.append(author);
  }
  if (v.cloud && v.p > 1 && !v.t && !complete) details.append(el('span','','P'+v.p));
  if (v.date > 0) details.append(el('span','published',published(v.date)));
  const more = button('', async ()=>{
    try {
      const {cardMenu} = await import('./browse-menu.js');
      if (more.isConnected) await cardMenu(more,v,watch,opts);
    } catch { toast('无法打开操作菜单，请刷新后再试'); }
  },'card-more');
  more.title = more.ariaLabel = '更多操作';
  more.setAttribute('aria-haspopup','dialog');
  more.append(icon('more'));
  details.append(more);
  a.append(thumb, el('h3','',v.title));
  box.append(a,details);
  if (opts.modules.queue !== false) box.append(saveButton(v, false, onRemove));
  return box;
}
export async function listen({id, p=1, t, volume, rate, list}) {
  const params = new URLSearchParams({id, p});
  for (const [key, value] of Object.entries({t, volume, rate, list})) if (value != null) params.set(key, value);
  const key = 'handoff:' + (await chrome.tabs.getCurrent()).id;
  await chrome.storage.session.set({[key]:{params:params.toString(), expires:Date.now()+30000}});
  location.replace('player.html');
}
