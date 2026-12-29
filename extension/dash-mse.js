// ISO BMFF SegmentBase. One flat SIDX maps presentation times to adjacent
// byte ranges. Refuse nested indexes, imprecise offsets and oversized parts.
const MiB = 1024*1024;
export function segments(bytes,offset) {
  const box = new DataView(bytes,offset);
  const fail = () => { throw new Error('无效的分片索引'); };
  if (box.byteLength < 32 || box.getUint32(4) !== 0x73696478) fail();
  const size = box.getUint32(0), version = box.getUint8(8), scale = box.getUint32(16);
  let p = 20;
  if (size > box.byteLength || version > 1 || !scale || size < (version ? 40 : 32)) fail();
  function value() {
    const n = version ? Number(box.getBigUint64(p)) : box.getUint32(p);
    p += version ? 8 : 4;
    if (!Number.isSafeInteger(n)) fail();
    return n;
  }
  let tick = value(), start = offset + size + value();
  const count = box.getUint16(p+2);
  p += 4;
  if (!count || p+count*12 !== size) fail();
  const result = [];
  for (let i=0;i<count;i++,p+=12) {
    const length = box.getUint32(p), duration = box.getUint32(p+4);
    if (!length || length > 24*MiB || !duration || !Number.isSafeInteger(start+length) || !Number.isSafeInteger(tick+duration)) fail();
    result.push({start,end:start+length-1,from:tick/scale,to:(tick+duration)/scale});
    start += length;
    tick += duration;
  }
  return result;
}

async function range(track,start,end,signal) {
  let expired;
  while (track.urls.length) {
    const task = new AbortController();
    try {
      const res = await fetch(track.urls[0],{headers:{Range:'bytes='+start+'-'+end},credentials:'omit',redirect:'error',
        signal:AbortSignal.any([signal,task.signal,AbortSignal.timeout(12000)])});
      const header = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(res.headers.get('content-range'));
      if (res.status !== 206 || !header || +header[1] !== start || +header[2] !== end) {
        const error = new Error('线路未返回请求的分片');
        error.expired = [401,403,410].includes(res.status);
        throw error;
      }
      // Never consume a full movie if the server ignores or misstates Range.
      const bytes = new Uint8Array(end-start+1);
      const reader = res.body.getReader();
      let n = 0;
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        bytes.set(value,n);
        n += value.length;
      }
      if (n !== bytes.length) throw new Error('分片不完整');
      return bytes.buffer;
    } catch (e) {
      task.abort();
      signal.throwIfAborted();
      if (e.expired) expired = e;
      if (track.urls.length === 1) throw expired || e;
      track.urls.shift();
    }
  }
}

function update(buffer,action,signal) {
  signal.throwIfAborted();
  return new Promise((resolve,reject) => {
    const cleanup = () => {
      buffer.removeEventListener('updateend',finish);
      buffer.removeEventListener('error',fail);
      signal.removeEventListener('abort',fail);
    };
    function finish() { cleanup(); resolve(); }
    function fail() { cleanup(); reject(new Error('无法写入媒体分片')); }
    signal.addEventListener('abort',fail,{once:true});
    buffer.addEventListener('error',fail);
    buffer.addEventListener('updateend',finish);
    try { action(); } catch (error) { cleanup(); reject(error); }
  });
}

async function prepare(buffer,track,signal) {
  const bytes = await range(track,0,track.indexEnd,signal);
  signal.throwIfAborted();
  const parts = segments(bytes,track.indexStart);
  await update(buffer,()=>buffer.appendBuffer(new Uint8Array(bytes,0,track.initEnd+1)),signal);
  return {track,buffer,parts,next:0};
}

function buffered(video,t) {
  const ranges = video.buffered;
  for (let i=0;i<ranges.length;i++) if (ranges.start(i) <= t && ranges.end(i) > t) return true;
  return false;
}

function locate(parts,time) {
  let low = 0, high = parts.length-1;
  while (low < high) {
    const mid = (low+high) >>> 1;
    if (parts[mid].to <= time) low = mid+1;
    else high = mid;
  }
  return low;
}

// At most one request per track. Group tiny adjacent fragments, bound both
// lead time and bytes, and retain a short tail for small backwards seeks.
async function feed(state,now,paused,signal,request) {
  const {buffer,parts,next,track} = state;
  const first = parts[next];
  if (!first || first.from >= now + (paused ? 1.5 : 18)) return false;
  const currentIndex = locate(parts,now), current = parts[currentIndex];
  if (first.start-current.start >= 24*MiB) return false;
  if (buffer.buffered.length) {
    const oldest = locate(parts,buffer.buffered.start(0));
    let keep = locate(parts,now-8);
    if (current.start-parts[oldest].start > 24*MiB) {
      while (keep < currentIndex && current.start-parts[keep].start > 16*MiB) keep++;
    } else if (parts[oldest].from >= now-14) keep = oldest;
    if (keep > oldest) {
      // Do not cut into the keyframe interval that contains currentTime.
      await update(buffer,()=>buffer.remove(0,parts[keep].from),signal);
      request.throwIfAborted();
    }
  }
  let last = next;
  while (last+1 < parts.length && parts[last].to < Math.min(first.from+3,now+(paused ? 1.5 : 18)) &&
      parts[last+1].end-first.start < 4*MiB) last++;
  const bytes = await range(track,first.start,parts[last].end,request);
  request.throwIfAborted();
  await update(buffer,()=>buffer.appendBuffer(bytes),signal);
  state.next = last+1;
  return true;
}

// The media element owns the only clock. No interval, frame loop, audio
// element or cross-track currentTime adjustments are needed.
export function attach(video,tracks,signal,failed) {
  const source = new MediaSource();
  const url = URL.createObjectURL(source);
  let states, fetches, target, seekingTo, busy = false;
  // Let the owner apply its resume time before requesting any media bytes.
  const metadata = new Promise(resolve=>video.addEventListener('loadedmetadata',resolve,{signal,once:true}));
  signal.addEventListener('abort',()=>{
    URL.revokeObjectURL(url);
    if (source.readyState === 'open') for (const b of source.sourceBuffers) {
      // A pending remove() cannot be aborted; detach() releases it instead.
      if (b.updating) try { b.abort(); } catch { /* removing */ }
    }
  },{once:true});
  source.addEventListener('sourceopen',async () => {
    try {
      // Chrome locks the stream set as soon as the first init is parsed.
      const buffers = tracks.map(track=>source.addSourceBuffer(track.mime));
      states = await Promise.all(tracks.map((track,i)=>prepare(buffers[i],track,signal)));
      signal.throwIfAborted();
      source.duration = Math.max(...states.map(s=>s.parts.at(-1).to));
      await metadata;
      signal.throwIfAborted();
      for (const name of ['timeupdate','play','waiting']) video.addEventListener(name,pump,{signal});
      video.addEventListener('seeking',seek,{signal});
      seek();
    } catch (e) { if (!signal.aborted) failed(e); }
  },{signal,once:true});
  video.src = url;

  function seek() {
    const now = video.currentTime;
    // A previous seek may already have scheduled removal of the range that
    // still appears in video.buffered. The most recent target always wins.
    if (now !== seekingTo && (seekingTo != null || !buffered(video,now))) {
      target = seekingTo = now;
      fetches?.abort();
    }
    pump();
  }
  async function pump() {
    if (busy || signal.aborted || !video.readyState) return;
    busy = true;
    try {
      while (!signal.aborted) {
        if (target != null) {
          const time = target;
          target = null;
          // Finish pending SourceBuffer updates before removing old ranges.
          await Promise.all(states.map(async state=>{
            const {buffer,parts} = state;
            if (buffer.buffered.length) await update(buffer,()=>buffer.remove(0,Infinity),signal);
            state.next = locate(parts,time-0.25);
          }));
          if (target != null) continue;
        }
        if (states.every(s=>s.next === s.parts.length)) {
          if (source.readyState === 'open') source.endOfStream();
          break;
        }
        fetches = new AbortController();
        const request = AbortSignal.any([signal,fetches.signal]);
        const results = await Promise.allSettled(states.map(state=>feed(state,video.currentTime,video.paused,signal,request)));
        if (request.aborted) continue;
        const error = results.find(r=>r.status === 'rejected');
        if (error) throw error.reason;
        if (!results.some(r=>r.value)) break;
      }
    } catch (error) { if (!signal.aborted) failed(error); }
    finally { busy = false; seekingTo = null; }
  }
}
