// Bilibili's fMP4 HLS rendition is already segmented for MediaSource.
// No TS/FLV transmuxer, worker, or remote player code on the normal path.
export function mediaURL(raw,base) {
  const u = new URL(raw,base);
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port ||
      !/\.bilivideo\.(com|cn|net)$/.test(u.hostname)) throw new Error('不支持的直播线路');
  u.protocol = 'https:';
  return u.href;
}
export function restricted(data) {
  return Boolean(data.is_locked || data.is_hidden || data.is_area_block || data.is_limited || (data.encrypted && !data.pwd_verified));
}
export function renditions(data,supported=type=>globalThis.MediaSource?.isTypeSupported(type)) {
  const play = data.playurl_info?.playurl;
  const candidates = [];
  if (data.live_status !== 1 || restricted(data)) return null;
  for (const stream of play?.stream || []) for (const format of stream.format || []) {
    if (format.format_name !== 'fmp4') continue;
    for (const codec of format.codec || []) {
      if (codec.drm || codec.is_drm) continue;
      // Only fall back from AVC when the site supplies a concrete codec
      // string and this browser can actually create the matching buffer.
      const name = codec.codec_name;
      const video = codec.video_codecs?.base || '';
      let type;
      if (name !== 'avc') {
        if (!((name === 'hevc' && /^(hvc1|hev1)\.[\w.]+$/.test(video)) ||
              (name === 'av1' && /^av01\.[\w.]+$/.test(video)))) continue;
        const audio = codec.audio_codecs?.base || 'mp4a.40.2';
        if (!/^mp4a\.40\.\d+$/.test(audio)) continue;
        type = 'video/mp4; codecs="'+video+','+audio+'"';
        if (!supported(type)) continue;
      }
      const sources = new Set();
      for (const line of codec.url_info || []) {
        try { sources.add(mediaURL(line.host + codec.base_url + (line.extra || ''))); }
        catch { /* skip unsupported mirrors */ }
      }
      if (sources.size) candidates.push({codec,type,sources:[...sources]});
    }
  }
  const levels = new Map();
  const choice = candidates.find(v=>v.codec.codec_name === 'avc') || candidates[0];
  if (!choice) return {levels,sources:[]};
  const {codec,type,sources} = choice;
  const current = Number(codec.current_qn);
  for (const qn of [current,...(codec.accept_qn || []).map(Number)]) {
    const label = play.g_qn_desc?.find(q=>Number(q.qn) === qn)?.desc;
    if (Number.isInteger(qn) && qn > 0 && qn <= 99999) levels.set(qn,label || String(qn));
  }
  return {current,levels,sources,type,codec:codec.codec_name};
}
function denied() { return Object.assign(new Error('此直播需要在原版观看'),{restricted:true}); }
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
    else if (/^#EXT-X-(SESSION-)?KEY:/.test(line) && !/^#EXT-X-KEY:METHOD=NONE$/.test(line)) throw denied();
    else if (line.startsWith('#EXT-X-BYTERANGE:')) throw new Error('不支持的直播分片');
    else if (line && !line.startsWith('#')) {
      if (!init || !Number.isSafeInteger(seq) || seq < 0 || items.length >= 1000) throw new Error('不支持的直播分片');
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
    try { run?.(); } catch (e) { reject(e); finish({type:'error'}); }
  });
}
async function read(url,signal,kind='part') {
  const response = await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error',
    signal:AbortSignal.any([signal,AbortSignal.timeout(9000)])});
  if ([401,403,412,429,451].includes(response.status)) throw denied();
  if (!response.ok) throw new Error('直播线路错误 ' + response.status);
  const limit = kind === 'part' ? 32*1024*1024 : 1024*1024;
  if (Number(response.headers.get('content-length')) > limit) throw new Error('直播分片过大');
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > limit) throw new Error('直播分片过大');
  return kind === 'list' ? playlist(new TextDecoder().decode(bytes),url) : bytes;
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
// Seconds of buffered media are observable, unlike encoder-to-glass latency.
// Hysteresis avoids flipping playback speed on each playlist poll.
export function catchUp(video,enabled) {
  const r = video.buffered;
  if (!r.length) return 0;
  const end = r.end(r.length-1);
  const ahead = end-video.currentTime;
  if (!video.paused && (ahead > (enabled ? 12 : 24) || video.currentTime < r.start(r.length-1)-0.1)) edge(video);
  if (video.playbackRate === 1.05 && (!enabled || end-video.currentTime <= 3)) video.playbackRate = 1;
  else if (enabled && !video.paused && video.playbackRate === 1 && end-video.currentTime > 6) video.playbackRate = 1.05;
  return Math.max(0,end-video.currentTime);
}
export async function playLine(video,url,scope,notice,{type,report,paused=false}={}) {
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
      const resumed = started && video.paused;
      if (resumed) {
        clearTimeout(timer);
        await until(video,'play',signal);
        edge(video);
        progressAt = performance.now();
        watchdog();
      }
      const {items,target,ended} = await read(url,signal,'list');
      // During a pause polling stops. If the playlist moved past our next
      // part, continue from a new decodable keyframe on the same mirror.
      if (last == null || (resumed && items[0].seq > last+1)) {
        const cutoff = Math.max(0,items.length - Math.max(2,Math.ceil(3/target)));
        const start = items.slice(0,cutoff+1).findLast(item=>item.key) || items.find(item=>item.key);
        if (!start) throw new Error('等待直播关键帧');
        last = start.seq - 1;
      }
      for (const part of items) {
        if (started && video.paused) break;
        if (part.seq <= last) continue;
        if (part.seq !== last+1 || (init && (part.cut || init !== part.init))) throw new Error('直播时间线已切换');
        if (!buffer) {
          init = part.init;
          const bytes = await read(init,signal,'init');
          signal.throwIfAborted();
          const format = type || mime(bytes);
          if (!MediaSource.isTypeSupported(format)) throw new Error('浏览器不支持此直播编码');
          buffer = media.addSourceBuffer(format);
          await until(buffer,'updateend',signal,()=>buffer.appendBuffer(bytes));
        }
        const bytes = await read(part.url,signal);
        const append = () => until(buffer,'updateend',signal,()=>buffer.appendBuffer(bytes));
        try { await append(); }
        catch (error) {
          if (error.name !== 'QuotaExceededError' || !buffer.buffered.length || video.currentTime-buffer.buffered.start(0) < 5) throw error;
          await until(buffer,'updateend',signal,()=>buffer.remove(0,video.currentTime-3));
          await append();
        }
        last = part.seq;
        watchdog();
        const r = buffer.buffered;
        if (!r.length) continue;
        if (!started) {
          started = true;
          video.currentTime = r.start(0)+0.04;
          if (paused) notice('已暂停 · 点击播放器继续');
          else video.play().catch(e=>{
            if (signal.aborted) return;
            if (e.name === 'NotAllowedError') notice('点击播放器开始直播');
            else if (e.name !== 'AbortError') stop();
          });
        }
        const end = r.end(r.length-1);
        const ahead = catchUp(video,localStorage.liveCatchup !== 'off');
        report?.(ahead);
        const trim = Math.min(video.currentTime-6,end-16);
        if (trim-r.start(0) > 8) await until(buffer,'updateend',signal,()=>buffer.remove(0,trim));
        if (video.currentTime !== previous) { progressAt = performance.now(); previous = video.currentTime; }
        if (!video.paused && performance.now()-progressAt > 12000) throw new Error('播放停滞');
      }
      if (ended) throw Object.assign(new Error('直播流已结束'),{ended:true});
      if (started && video.paused) continue;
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
