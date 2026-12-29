// The public XML list is a sample for this part. Never interpret advanced
// danmaku (positioning scripts, HTML, etc.) as executable or formatted text.
export function cueFrom(fields, text) {
  const [time, mode, , color] = fields.split(',',4).map(Number);
  if (!Number.isFinite(time) || time < 0 || ![1,2,3,4,5].includes(mode)) return null;
  const message = text.trim().slice(0,120);
  if (!message) return null;
  return {time, mode, text:message, color:Number.isInteger(color) && color >= 0 && color <= 0xffffff
    ? '#' + color.toString(16).padStart(6,'0') : '#ffffff'};
}

export function lowerBound(cues, time) {
  let lo = 0, hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

async function load(cid, signal) {
  const res = await fetch('https://api.bilibili.com/x/v1/dm/list.so?oid=' + encodeURIComponent(cid), {
    credentials:'include', signal
  });
  if (!res.ok) throw new Error('弹幕加载失败（' + res.status + '）');
  const xml = await res.text();
  if (xml.length > 4000000 || xml.includes('<!DOCTYPE')) throw new Error('弹幕数据异常');
  const doc = new DOMParser().parseFromString(xml,'text/xml');
  if (doc.documentElement.tagName !== 'i' || doc.querySelector('parsererror')) throw new Error('暂时无法读取弹幕');
  const cues = [];
  for (const d of doc.getElementsByTagName('d')) {
    const cue = cueFrom(d.getAttribute('p') || '',d.textContent);
    if (cue) cues.push(cue);
    if (cues.length === 10000) break;
  }
  return cues.sort((a,b) => a.time-b.time);
}

// Only the currently visible lanes have DOM nodes. The compositor moves text;
// video events drive admission, with no requestAnimationFrame loop or timer.
export async function mountDanmaku({cid, video, layer, status, settings, signal}) {
  const cues = await load(cid, signal);
  if (signal.aborted) return;
  if (!cues.length) { status.textContent = '本集暂无弹幕'; return; }
  let index = 0, visible = false, running = !video.paused && video.readyState >= 3;
  let lanes = 0, rows = 0, width = 0, line = 0, blocked = [];
  const active = new Map();
  function clear() {
    for (const motion of active.values()) motion.cancel();
    active.clear();
    layer.replaceChildren();
  }
  function reset() {
    clear();
    index = lowerBound(cues, video.currentTime - 0.4);
  }
  function layout() {
    width = layer.clientWidth;
    const size = Math.round(Math.min(28,Math.max(15,width / 38)));
    line = size + 9;
    rows = Math.max(1,Math.floor((layer.clientHeight - 58) / line));
    lanes = Math.min(Number(settings.density.value),rows);
    layer.style.fontSize = size + 'px';
    layer.style.opacity = settings.opacity.value / 100;
    blocked = settings.words.value.toLowerCase().split(/[,，]/).map(s => s.trim()).filter(Boolean);
    reset();
  }
  function show(cue) {
    if (active.size >= lanes) return;
    const fixed = cue.mode >= 4;
    const bottom = cue.mode === 4;
    let lane = bottom ? rows - 1 : 0;
    while (active.has(lane)) lane += bottom ? -1 : 1;
    if (blocked.some(w => cue.text.toLowerCase().includes(w))) return;
    const node = document.createElement('span');
    node.textContent = cue.text;
    node.style.color = cue.color;
    node.style.top = (8 + lane * line) + 'px';
    layer.append(node);
    const frames = fixed ? [{opacity:1},{opacity:1}] : [{transform:'translateX(' + width + 'px)'},{transform:'translateX(-100%)'}];
    if (fixed) node.className = 'fixed-cue';
    const motion = node.animate(frames,{duration:fixed ? 3800 : 7500,fill:'both'});
    motion.playbackRate = video.playbackRate;
    active.set(lane,motion);
    motion.onfinish = () => {
      if (active.get(lane) === motion) active.delete(lane);
      node.remove();
    };
  }
  function tick() {
    if (!running || video.paused || video.seeking || !visible || document.hidden || !width) return;
    const now = video.currentTime;
    if (cues[index]?.time < now - 1) index = lowerBound(cues,now - 0.5);
    while (index < cues.length && cues[index].time <= now) show(cues[index++]);
  }
  function freeze() {
    running = false;
    for (const m of active.values()) m.pause();
  }
  function resume() {
    running = true;
    for (const m of active.values()) m.play();
    tick();
  }
  function visibility() { reset(); tick(); }
  const intersection = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    visibility();
  });
  const resize = new ResizeObserver(layout);
  intersection.observe(layer);
  resize.observe(layer);
  for (const [event,fn] of Object.entries({timeupdate:tick, playing:resume, pause:freeze, waiting:freeze,
    seeking:reset, seeked:reset, emptied:reset, ended:clear, ratechange:() => {
      for (const m of active.values()) m.playbackRate = video.playbackRate;
    }})) video.addEventListener(event,fn,{signal});
  document.addEventListener('visibilitychange',visibility,{signal});
  settings.box.addEventListener('change',layout,{signal});
  signal.addEventListener('abort',() => { intersection.disconnect(); resize.disconnect(); clear(); },{once:true});
  status.textContent = cues.length + ' 条';
  layout();
}
