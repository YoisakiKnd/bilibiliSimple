import {request} from './bili.js';
import {el, toast} from './ui.js';

function source(value) {
  try {
    const url = new URL(value,'https://www.bilibili.com');
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port && url.hostname.endsWith('.hdslb.com')) return url.href;
  } catch { /* ignore unavailable languages */ }
}
export async function chooseCaptions(button,video,aid,cid,signal) {
  const {subtitle} = await request('/x/player/v2',{aid,cid},AbortSignal.any([signal,AbortSignal.timeout(12000)]));
  if (signal.aborted) return;
  const choices = (subtitle?.subtitles || []).filter(s=>source(s.subtitle_url));
  if (!choices.length) throw new Error('当前分 P 暂无可用字幕，部分字幕需登录');
  const menu = el('select','captions');
  menu.ariaLabel = '字幕语言';
  menu.add(new Option('字幕关闭',''));
  choices.forEach((s,i)=>menu.add(new Option(s.lan_doc || s.lan,String(i))));
  button.replaceWith(menu);
  const track = video.addTextTrack('subtitles','轻站字幕');
  track.mode = 'disabled';
  let last;
  function clear() {
    last?.abort();
    menu.ariaBusy = 'false';
    if (track.mode !== 'disabled') {
      track.mode = 'hidden';
      for (const cue of Array.from(track.cues)) track.removeCue(cue);
    }
    track.mode = 'disabled';
  }
  signal.addEventListener('abort',clear,{once:true});
  menu.onchange = async () => {
    clear();
    if (!menu.value) return;
    menu.ariaBusy = 'true';
    last = new AbortController();
    const scope = AbortSignal.any([last.signal,signal]);
    try {
      const timeout = AbortSignal.any([scope,AbortSignal.timeout(12000)]);
      const response = await fetch(source(choices[menu.value].subtitle_url),{signal:timeout,credentials:'omit',redirect:'error'});
      if (!response.ok || Number(response.headers.get('content-length')) > 4000000) throw new Error();
      const {body} = await response.json();
      if (scope.aborted) return;
      if (!Array.isArray(body) || body.length > 20000) throw new Error();
      track.mode = 'hidden';
      for (const item of body) {
        const {from,to,content} = item || {};
        if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || typeof content !== 'string' || !content.trim()) continue;
        const text = content.replaceAll('&','&amp;').replaceAll('<','&lt;');
        track.addCue(new VTTCue(from,to,text));
      }
      if (!track.cues.length) throw new Error();
      track.mode = 'showing';
      menu.ariaBusy = 'false';
    } catch {
      if (scope.aborted) return;
      menu.value = '';
      clear();
      toast('无法加载该字幕，请换一种语言或重试');
    }
  };
  menu.value = '0';
  await menu.onchange();
}
