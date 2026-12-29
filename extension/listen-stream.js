import {listenTracks} from './listen.js';

// One instance per chapter. No polling while audio is playing; a watchdog is
// armed only at startup or when the native audio element actually runs dry.
export class ListenStream {
  ready = false;
  failures = 0;
  sources = [];
  tracks = [];

  constructor(audio, {bvid,cid,at,autoplay,signal,status,quality,loaded}) {
    Object.assign(this,{audio,bvid,cid,at,autoplay,signal,status,quality,loaded});
    signal.addEventListener('abort', () => this.reset(), {once:true});
    window.addEventListener('online', () => {
      if (this.recovering) this.connect();
    },{signal});
    audio.addEventListener('waiting', () => {
      if (!this.ready || !this.autoplay) return;
      this.status('缓冲中');
      this.watch();
    },{signal});
    audio.addEventListener('playing', () => {
      if (!this.ready || audio.paused) return;
      clearTimeout(this.timer);
      this.started = Date.now();
      this.status('纯音频 · 播放中');
    },{signal});
    audio.addEventListener('pause', () => {
      if (!this.ready || !audio.paused || audio.error) return;
      this.autoplay = false;
      clearTimeout(this.timer);
      this.status('已暂停');
    },{signal});
  }

  get position() { return this.ready ? this.audio.currentTime : this.at; }

  reset() {
    clearTimeout(this.timer);
    this.request?.abort();
    this.recovering = false;
    this.at = this.position;
    this.ready = false;
    const a = this.audio;
    a.onerror = a.onloadedmetadata = null;
    if (!a.hasAttribute('src')) return;
    a.pause();
    a.removeAttribute('src');
    a.load();
  }

  watch() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.nextSource(), 18000);
  }

  async connect() {
    this.reset();
    if (!navigator.onLine) return this.recover();
    this.status(this.failures ? '重新连接中' : '连接中');
    this.request = new AbortController();
    const {signal} = this.request;
    try {
      const timeout = AbortSignal.timeout(15000);
      const tracks = await listenTracks(this.bvid,this.cid,AbortSignal.any([signal,timeout]));
      if (signal.aborted) return;
      this.tracks = tracks;
      this.select();
    } catch (error) {
      if (signal.aborted) return;
      if (error.name === 'TimeoutError' || error.message === 'Failed to fetch') return this.recover();
      // Site restrictions and unavailable independent tracks are terminal.
      this.status('未能播放',error.message,true);
    }
  }

  select() {
    const selected = this.tracks.find(t => t.id === localStorage.audioQuality);
    const tracks = selected ? [selected] : this.tracks;
    this.sources = tracks.flatMap(track => track.urls.map(url => ({url,track})));
    if (this.ready && tracks[0].urls.includes(this.audio.src)) {
      this.sources = this.sources.filter(source => source.url !== this.audio.src);
      return;
    }
    this.nextSource();
  }

  nextSource() {
    this.reset();
    if (!navigator.onLine || !this.sources.length) return this.recover();
    const {url,track} = this.sources.shift();
    const a = this.audio;
    this.quality(this.tracks,track);
    this.status('加载音轨');
    a.onerror = () => this.nextSource();
    a.onloadedmetadata = () => {
      if (!Number.isFinite(a.duration) || !a.duration) return this.nextSource();
      a.onloadedmetadata = null;
      a.currentTime = this.at < a.duration ? this.at : 0;
      this.ready = true;
      this.loaded();
      if (!this.autoplay) {
        clearTimeout(this.timer);
        this.status('已暂停');
      } else this.play();
    };
    a.src = url;
    a.playbackRate = a.defaultPlaybackRate;
    this.watch();
  }

  recover() {
    this.recovering = true;
    if (this.started && Date.now() - this.started > 30000) this.failures = 0;
    this.started = 0;
    if (!navigator.onLine) {
      this.status('网络已断开','联网后将从断点恢复',true);
    } else if (this.failures < 2) {
      // After trying mirrors, renew expired signed URLs at the API. Bound
      // retries even if every refresh returns the very same broken URL.
      this.status('正在重连','连接中断，正在恢复音轨…',true);
      this.timer = setTimeout(() => this.connect(), [800,3200][this.failures++]);
    } else this.status('未能播放','音轨连接失败，请检查网络后重试',true);
  }

  async play() {
    this.autoplay = true;
    if (!this.ready || !this.audio.paused) return;
    this.watch();
    const request = this.request;
    try {
      await this.audio.play();
    } catch (error) {
      if (request !== this.request || !this.ready || error.name === 'AbortError' || this.audio.error) return;
      this.pause();
      this.status('等待播放','请点击播放按钮开始收听');
    }
  }

  pause() {
    this.autoplay = false;
    if (this.ready) clearTimeout(this.timer);
    this.audio.pause();
  }
}
