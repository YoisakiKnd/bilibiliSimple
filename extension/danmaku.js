import {loadSegment, SEGMENT_SECONDS} from './dm-data.js';
export {cueFrom} from './dm-data.js';

export function lowerBound(cues, time) {
  let lo = 0, hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Stage can open settings before enabling danmaku. Never fetch from here.
export function configureDanmaku(settings) {
  if (settings.area) return;
  function field(key,label,values,initial) {
    const wrap = document.createElement('label');
    const input = document.createElement(values ? 'select' : 'input');
    const name = 'dm' + key[0].toUpperCase() + key.slice(1);
    if (values) {
      for (const [value,text] of values) input.add(new Option(text,value));
      input.value = localStorage[name] || initial;
      if (!input.value) input.value = initial;
    } else {
      input.type = 'checkbox';
      input.checked = (localStorage[name] ?? initial) === 'on';
    }
    input.className = 'dm-' + key;
    input.onchange = () => { localStorage[name] = values ? input.value : input.checked ? 'on' : 'off'; };
    wrap.append(label,input);
    settings.words.parentElement.before(wrap);
    settings[key] = input;
  }
  field('area','区域',[[25,'顶部 ¼'],[50,'上半屏'],[75,'¾ 屏'],[100,'全屏']],100);
  field('size','字号',[[0.8,'小'],[1,'标准'],[1.25,'大'],[1.5,'特大']],1);
  field('speed','速度',[0.75,1,1.25,1.5,2].map(n=>[n,n+'×']),1);
  field('scroll','滚动',null,'on');
  field('top','顶部',null,'on');
  field('bottom','底部',null,'on');
  field('colored','彩色',null,'on');
  field('dedupe','合并重复',null,'on');
}

// Media events drive admission. A single, short, two-segment cache is scoped
// to this mount. No timers, animation-frame polling, or full-video downloads.
export function mountDanmaku({cid, video, layer, status, settings, signal}) {
  if (signal.aborted) return;
  configureDanmaku(settings);
  if (video.readyState < 2) status.textContent = '等待播放';
  const cache = new Map();
  const active = new Map();
  const recent = new Map();
  let visible = false, running = !video.paused && video.readyState >= 3;
  let rows, width, line, density, blocked;
  let task, current, index = 0;
  function clear() {
    for (const motion of active.values()) motion.cancel();
    active.clear();
    recent.clear();
    layer.replaceChildren();
  }
  function reset() {
    clear();
    if (current) index = lowerBound(current.cues,video.currentTime - 0.4);
  }
  function layout() {
    width = layer.clientWidth;
    const size = Math.round(Math.min(28,Math.max(15,width / 38)) * settings.size.value);
    line = Math.ceil(size * 1.25) + 6;
    const available = (layer.clientHeight - 58) * settings.area.value / 100;
    rows = Math.max(1,Math.floor(available / line));
    density = Math.min(rows,Number(settings.density.value) || 6);
    layer.style.fontSize = size + 'px';
    layer.style.opacity = settings.opacity.value / 100;
    blocked = settings.words.value.toLowerCase().split(/[,，]/).map(s => s.trim()).filter(Boolean);
    reset();
    tick();
  }

  function show(cue,now) {
    const kind = cue.mode === 4 ? 'bottom' : cue.mode === 5 ? 'top' : 'scroll';
    if (!settings[kind].checked || (!settings.colored.checked && cue.color !== '#ffffff')) return;
    const key = cue.text.toLowerCase();
    if (blocked.some(w => key.includes(w)) || (settings.dedupe.checked && recent.has(key))) return;
    // Fixed and moving text share the same grid. A row stays occupied until
    // its animation finishes, so even very long messages cannot catch up.
    let lane = kind === 'bottom' ? rows-1 : 0;
    while (active.has(lane)) lane += kind === 'bottom' ? -1 : 1;
    const node = document.createElement('span');
    node.textContent = cue.text;
    node.style.color = cue.color;
    node.style.top = (8 + lane * line) + 'px';
    layer.append(node);
    const fixed = kind !== 'scroll';
    const frames = fixed ? [{opacity:1},{opacity:1}] : [{transform:'translateX(' + width + 'px)'},{transform:'translateX(-100%)'}];
    if (fixed) node.className = 'fixed-cue';
    const motion = node.animate(frames,{duration:(fixed ? 3800 : 7500)/settings.speed.value,fill:'both'});
    motion.playbackRate = video.playbackRate;
    active.set(lane,motion);
    recent.set(key,now);
    motion.onfinish = () => {
      if (active.get(lane) === motion) active.delete(lane);
      node.remove();
    };
  }

  function stopLoad() {
    task?.controller.abort();
    task = null;
  }
  async function load(part) {
    if (task?.part === part) return;
    stopLoad();
    const controller = new AbortController();
    task = {part,controller};
    let data;
    try {
      data = await loadSegment(cid,part,controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      data = {error,cues:[]};
    }
    if (controller.signal.aborted) return;
    task = null;
    cache.set(part,data);
    if (cache.size > 2) cache.delete(cache.keys().next().value);
    tick();
  }
  function use(data,part) {
    current = data;
    index = lowerBound(data.cues,video.currentTime - 0.6);
    if (data.error) {
      const retry = document.createElement('button');
      retry.textContent = '弹幕加载失败，重试';
      retry.onclick = () => { cache.delete(part); current = null; tick(); };
      status.replaceChildren(retry);
      status.title = data.error.message;
    } else {
      status.title = data.xml ? '分段接口不可用，显示当前分 P 的部分弹幕' : '当前 6 分钟片段 · 第 ' + part + ' 段';
      status.textContent = (data.xml ? '精简 · ' : '本段 ') + data.cues.length + ' 条';
    }
  }
  function tick() {
    if (!visible || document.hidden || !width || signal.aborted || video.seeking || video.ended || video.readyState < 2) return;
    const now = video.currentTime;
    const part = Math.floor(now/SEGMENT_SECONDS) + 1;
    if (!current?.xml) {
      const data = cache.get(part);
      if (!data) {
        if (task?.part !== part || current) {
          current = null;
          status.title = '';
          status.textContent = '正在加载…';
          load(part);
        }
        return;
      }
      if (current !== data) {
        cache.delete(part);
        cache.set(part,data);
        use(data,part);
      }
    }
    if (!running || video.paused || current.error) return;
    const end = part * SEGMENT_SECONDS;
    if (!current.xml && end-now < 5 && end < video.duration && !cache.has(part+1)) load(part+1);
    for (const [key,time] of recent) if (now-time > 10) recent.delete(key);
    const cues = current.cues;
    if (cues[index]?.time < now - 1) index = lowerBound(cues,now - 0.5);
    while (index < cues.length && cues[index].time <= now) {
      const item = cues[index++];
      if (active.size < density) show(item,now);
    }
  }
  function freeze() {
    running = false;
    for (const motion of active.values()) motion.pause();
  }
  function resume() {
    running = true;
    for (const motion of active.values()) motion.play();
    tick();
  }
  function visibility() {
    reset();
    if (document.hidden || !visible) stopLoad();
    else tick();
  }
  const intersection = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    visibility();
  });
  const resize = new ResizeObserver(layout);
  intersection.observe(layer);
  resize.observe(layer);
  for (const [event,fn] of Object.entries({timeupdate:tick,loadeddata:tick,playing:resume,pause:freeze,waiting:freeze,
    seeking:reset,seeked:() => { reset(); tick(); },emptied:reset,ended:clear,ratechange:() => {
      for (const motion of active.values()) motion.playbackRate = video.playbackRate;
    }})) video.addEventListener(event,fn,{signal});
  document.addEventListener('visibilitychange',visibility,{signal});
  settings.box.addEventListener('change',layout,{signal});
  signal.addEventListener('abort',() => {
    intersection.disconnect();
    resize.disconnect();
    stopLoad();
    clear();
  },{once:true});
  layout();
}
