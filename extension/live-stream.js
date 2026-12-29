// Bilibili's AVC/fMP4 HLS rendition is already segmented for MediaSource.
// No TS/FLV transmuxer, worker, or remote player code on the normal path.
export function mediaURL(raw,base) {
  const u = new URL(raw,base);
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port ||
      !/\.bilivideo\.(com|cn|net)$/.test(u.hostname)) throw new Error('不支持的直播线路');
  u.protocol = 'https:';
  return u.href;
}
export function renditions(data) {
  const play = data.playurl_info?.playurl;
  const sources = new Set(), levels = new Map();
  let current;
  if (data.live_status !== 1 || data.is_locked || data.is_hidden || (data.encrypted && !data.pwd_verified)) return null;
  for (const stream of play?.stream || []) for (const format of stream.format || []) {
    if (format.format_name !== 'fmp4') continue;
    for (const codec of format.codec || []) {
      if (codec.codec_name !== 'avc') continue;
      current = codec.current_qn;
      for (const qn of [current,...(codec.accept_qn || [])]) {
        const label = play.g_qn_desc?.find(q=>q.qn === qn)?.desc;
        if (qn) levels.set(qn,label || String(qn));
      }
      for (const line of codec.url_info || []) {
        try { sources.add(mediaURL(line.host + codec.base_url + (line.extra || ''))); }
        catch { /* skip unsupported mirrors */ }
      }
    }
  }
  return {current,levels,sources:[...sources]};
}
export function playlist(text,base) {
  let seq = 0, init, target = 2, key = true, cut = false, ended = false;
  const items = [];
  for (const line of text.trim().split(/\r?\n/)) {
    if (line.startsWith('#EXT-X-MAP:')) {
      const path = line.match(/URI="([^"]+)"/)?.[1];
      if (path) init = mediaURL(path,base);
    } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) seq = Number(line.split(':')[1]);
    else if (line.startsWith('#EXT-X-TARGETDURATION:')) target = Number(line.split(':')[1]) || target;
    else if (line.startsWith('#EXT-BILI-AUX:')) key = !line.includes('|N|');
    else if (line === '#EXT-X-DISCONTINUITY') cut = true;
    else if (line === '#EXT-X-ENDLIST') ended = true;
    else if (line.startsWith('#EXT-X-KEY:') && !line.includes('METHOD=NONE')) throw new Error('请在原版观看此直播');
    else if (line && !line.startsWith('#')) {
      if (!init || !Number.isSafeInteger(seq)) throw new Error('不支持的直播分片');
      items.push({seq:seq++,url:mediaURL(line,base),key,cut,init});
      key = true;
      cut = false;
    }
  }
  if (!items.length) throw new Error('暂时没有直播分片');
  return {items,target,ended};
}
export function delay(ms,signal) {
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const timer = setTimeout(()=>{ signal.removeEventListener('abort',cancel); resolve(); },ms);
    function cancel() { clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort',cancel,{once:true});
  });
}
function until(el,event,signal,run) {
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    function finish(e) {
      el.removeEventListener(event,finish);
      el.removeEventListener('error',finish);
      signal.removeEventListener('abort',finish);
      if (e.type === event) resolve();
      else reject(signal.reason || new Error('媒体解码失败'));
    }
    signal.addEventListener('abort',finish,{once:true});
    el.addEventListener(event,finish);
    el.addEventListener('error',finish);
    try { run?.(); } catch { finish({type:'error'}); }
  });
}
async function read(url,signal,list=false) {
  const response = await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error',
    signal:AbortSignal.any([signal,AbortSignal.timeout(9000)])});
  if (!response.ok) throw new Error('直播线路错误 ' + response.status);
  return list ? playlist(await response.text(),url) : response.arrayBuffer();
}
function mime(init) {
  const bytes = new Uint8Array(init);
  const ascii = new TextDecoder('latin1').decode(bytes);
  const i = ascii.indexOf('avcC');
  if (i < 0) throw new Error('当前直播缺少 AVC 视频');
  const profile = Array.from(bytes.slice(i+5,i+8),n=>n.toString(16).padStart(2,'0')).join('');
  return 'video/mp4; codecs="avc1.' + profile + (ascii.includes('mp4a') ? ',mp4a.40.2' : '') + '"';
}
export function edge(video) {
  const r = video.buffered;
  if (r.length) video.currentTime = Math.max(r.start(r.length-1),r.end(r.length-1)-2);
}
export function detach(video) {
  video.pause();
  video.removeAttribute('src');
  video.load();
}
export async function playLine(video,url,scope,notice) {
  const controller = new AbortController();
  const signal = AbortSignal.any([scope,controller.signal]);
  const media = new MediaSource();
  const src = URL.createObjectURL(media);
  let timer;
  const stop = () => controller.abort(new Error('直播流中断'));
  function watchdog() {
    clearTimeout(timer);
    timer = setTimeout(stop,14000);
  }
  try {
    watchdog();
    video.addEventListener('error',stop,{signal});
    await until(media,'sourceopen',signal,()=>{ video.src = src; });
    let last,init,buffer,started = false,progressAt = performance.now(),previous = -1;
    while (!signal.aborted) {
      if (started && video.paused) {
        clearTimeout(timer);
        await until(video,'play',signal);
        edge(video);
        progressAt = performance.now();
        watchdog();
      }
      const {items,target,ended} = await read(url,signal,true);
      if (last == null) {
        const cutoff = Math.max(0,items.length - Math.max(2,Math.ceil(3/target)));
        const start = items.slice(0,cutoff+1).findLast(item=>item.key) || items.find(item=>item.key);
        if (!start) throw new Error('等待直播关键帧');
        last = start.seq - 1;
      }
      for (const part of items) {
        if (part.seq <= last) continue;
        if (part.seq !== last+1 || (init && (part.cut || init !== part.init))) throw new Error('直播时间线已切换');
        if (!buffer) {
          init = part.init;
          const bytes = await read(init,signal);
          signal.throwIfAborted();
          buffer = media.addSourceBuffer(mime(bytes));
          await until(buffer,'updateend',signal,()=>buffer.appendBuffer(bytes));
        }
        const bytes = await read(part.url,signal);
        await until(buffer,'updateend',signal,()=>buffer.appendBuffer(bytes));
        last = part.seq;
        watchdog();
        const r = buffer.buffered;
        if (!r.length) continue;
        if (!started) {
          started = true;
          video.currentTime = r.start(0)+0.04;
          video.play().catch(e=>{ if (!signal.aborted && e.name === 'NotAllowedError') notice('点击播放器开始直播'); });
        }
        const end = r.end(r.length-1);
        if (!video.paused && (end-video.currentTime > 12 || video.currentTime < r.start(r.length-1)-0.1)) edge(video);
        if (end-r.start(0) > 32) await until(buffer,'updateend',signal,()=>buffer.remove(0,end-20));
        if (video.currentTime !== previous) { progressAt = performance.now(); previous = video.currentTime; }
        if (!video.paused && performance.now()-progressAt > 12000) throw new Error('播放停滞');
      }
      if (ended) throw new Error('直播流已结束');
      await delay(Math.max(550,Math.min(3000,target*800)),signal);
    }
    signal.throwIfAborted();
  } finally {
    clearTimeout(timer);
    controller.abort();
    URL.revokeObjectURL(src);
    if (video.src === src) detach(video);
  }
}
