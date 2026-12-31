import {request} from './bili.js';
import {choose,levelName,renditions,sources} from './dash.js';
import {button,anchor} from './ui.js';
import {original} from './catalog.js';

// One generation owns the API request, the media load and both SourceBuffers.
// Never read back a zero time/paused state caused by our own detach().
export function player(video,{id,cid,route,start,quality,audio,codec,speed,note,format}) {
  let task, at = start, autoplay = true, ready = false, closed = false;
  const preferred = () => /^[1-9]\d{0,5}$/.test(localStorage.quality) ? Number(localStorage.quality) : 64;
  function position() { return ready ? video.currentTime : at; }
  function detach() {
    if (ready) {
      at = video.currentTime;
      if (!video.error) autoplay = !video.paused;
    }
    ready = false;
    task?.abort();
    if (video.hasAttribute('src')) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
  }
  function unavailable(message) {
    detach();
    quality.disabled = !quality.length;
    audio.disabled = !audio.length;
    codec.disabled = false;
    const failed = task;
    const retry = button('重新连接',()=>{if (task === failed) connect();},'pill video-retry');
    note.replaceChildren(message+' ',retry,' ',anchor('用原版播放 ↗',original({...route,t:at})));
  }
  function levels(data,ids,current) {
    quality.replaceChildren(...Array.from(new Set(ids),id=>new Option(levelName(data,id),id)));
    quality.value = current;
  }
  function load(hint,recover) {
    const {signal} = task;
    let timeout;
    const clear = () => clearTimeout(timeout);
    const waiting = () => {
      clear();
      timeout = setTimeout(()=>recover(new DOMException('缓冲超时','TimeoutError')),30000);
    };
    signal.addEventListener('abort',clear,{once:true});
    video.addEventListener('error',()=>recover(video.error || new Error('无法播放')),{signal});
    video.addEventListener('waiting',waiting,{signal});
    video.addEventListener('canplay',clear,{signal});
    video.addEventListener('playing',()=>{clear();note.textContent = hint;},{signal});
    video.addEventListener('play',()=>{autoplay = true;},{signal});
    video.addEventListener('pause',()=>{if (ready && !video.error) autoplay = false;},{signal});
    video.addEventListener('loadedmetadata',()=>{
      if (at > 0 && at < video.duration) video.currentTime = at;
      video.playbackRate = Number(speed.value);
      ready = true;
      note.textContent = hint;
      if (autoplay) video.play().catch(e=>{
        if (!signal.aborted && e.name === 'NotAllowedError') {
          autoplay = false;
          note.textContent = '点击视频开始播放';
        }
      });
    },{signal,once:true});
    quality.disabled = codec.disabled = false;
    audio.disabled = !audio.length;
    waiting();
  }
  function mp4(data,qn,renewed) {
    audio.replaceChildren();
    format.textContent = 'MP4';
    if (data.durl?.length !== 1 || !data.format?.includes('mp4')) return unavailable('没有可用的单文件 MP4。');
    const urls = sources(data.durl[0],'mp4');
    if (!urls.length) return unavailable('暂不支持 B 站返回的 MP4 播放地址。');
    const current = Number(data.quality) || qn;
    const offered = Array.isArray(data.accept_quality) ? data.accept_quality.filter(q=>[6,16,32,64,80].includes(q)) : [];
    levels(data,[...offered,current],current);
    const hint = current === qn ? '' : '按 B 站实际可用清晰度播放';
    function next() {
      const {signal} = task;
      const url = urls.shift();
      load(hint,error=>{
        if (signal.aborted) return;
        const deadline = Number(new URL(url).searchParams.get('deadline'));
        if (urls.length) {
          detach();
          task = new AbortController();
          next();
        } else if (!renewed && (error.code === MediaError.MEDIA_ERR_NETWORK || (deadline && deadline*1000 < Date.now()))) {
          connect(true,true);
        } else if (error.name === 'TimeoutError') unavailable('视频线路连接超时，请检查网络。');
        else if (error.code === MediaError.MEDIA_ERR_DECODE) unavailable('浏览器无法解码视频，请尝试其他清晰度或编码。');
        else unavailable('MP4 播放线路均不可用，请检查网络或内容拦截设置。');
      });
      video.src = url;
    }
    next();
  }
  async function connect(forceMP4 = false,renewed = false) {
    if (closed) return;
    detach();
    task = new AbortController();
    const {signal} = task;
    quality.disabled = audio.disabled = codec.disabled = true;
    const qn = preferred();
    const direct = forceMP4 || codec.value === 'mp4' || !globalThis.MediaSource?.isTypeSupported;
    note.textContent = forceMP4 ? '正在连接兼容线路…' : '正在连接视频…';
    let data;
    try {
      const query = direct ? {fnval:1,platform:'html5',high_quality:1} : {fnval:4048,fnver:0,fourk:1};
      data = await request('/x/player/playurl',{bvid:id,cid,qn,...query},AbortSignal.any([signal,AbortSignal.timeout(15000)]));
    } catch (e) {
      // An API access restriction is not a codec failure. Never retry it.
      if (!signal.aborted) unavailable(e.name === 'TimeoutError' ? '连接超时。' : e.message);
      return;
    }
    if (signal.aborted) return;
    try {
      if (direct || (data.durl?.length === 1 && data.format?.includes('mp4'))) return mp4(data,qn,renewed);
      const tracks = renditions(data.dash);
      const selected = await choose(tracks,qn,localStorage.watchAudio,codec.value);
      if (signal.aborted) return;
      if (!selected) return connect(true);
      const {attach} = await import('./dash-mse.js');
      if (signal.aborted) return;
      const [picture,sound] = selected;
      levels(data,tracks.video.map(t=>t.id),picture.id);
      const bitrate = t => t.bandwidth > 0 ? Math.round(t.bandwidth/1000)+' kbps' : '音轨 '+t.id;
      audio.replaceChildren(new Option('自动 · '+bitrate(tracks.audio[0]),'auto'),
        ...tracks.audio.map(t=>new Option(bitrate(t),t.id)));
      audio.value = localStorage.watchAudio === String(sound.id) ? sound.id : 'auto';
      format.textContent = 'DASH · '+picture.family.toUpperCase()+' + AAC';
      const recover = error => {
        if (signal.aborted) return;
        if (!renewed && error.expired) connect(false,true);
        else connect(true);
      };
      load(picture.id === qn ? '' : '按 B 站实际可用清晰度播放',recover);
      attach(video,selected,signal,recover);
    } catch {
      if (signal.aborted) return;
      if (!direct) return connect(true);
      unavailable('无法读取视频流。');
    }
  }
  for (const [select,key] of [[quality,'quality'],[codec,'watchCodec'],[audio,'watchAudio']]) {
    select.onchange = () => {
      if (!select.value) return;
      localStorage[key] = select.value;
      connect();
    };
  }
  return {connect,position,stop(){closed = true;detach();},pause(){video.pause();autoplay = false;}};
}
