import {request} from './bili.js';
import {mountQueue} from './queue.js';
import {normalize, link, original, publicUrl, playable, filterVideos} from './catalog.js';
import {navigate, setLink, syncAddress} from './navigation.js';
import {$, anchor, el, button, icon, count, card, saveButton, readList, remember, listen, toast} from './ui.js';

export async function watch(main, r, opts, signal) {
  const enabled = key => opts.modules[key] !== false;
  main.append(el('p','empty','正在打开视频…'));
  const query = /^av/i.test(r.id) ? {aid:r.id.slice(2)} : {bvid:r.id};
  const info = await request('/x/web-interface/view', query, signal);
  if (signal.aborted) return;
  const page = info.pages?.[r.p-1];
  if (!page || info.redirect_url) throw new Error('轻站暂不支持此视频或分 P，请使用原版播放。');
  const item = normalize(info);
  const id = item.id;
  const recent = enabled('recent') && readList('recent').find(x => x.id === id && x.p === r.p);
  const start = r.t || recent?.t || 0;
  const video = el('video');
  video.controls = true;
  video.playsInline = true;
  video.volume = Number(localStorage.volume ?? 0.7);
  const title = info.pages.length > 1 ? 'P' + r.p + ' · ' + page.part : info.title;
  document.title = title + ' · 轻站';
  const panel = el('section','watch');
  let queue;
  function partLink(p) {
    return link('watch', queue ? {id,p,list:queue.order} : {id,p});
  }
  panel.append(video);
  if (enabled('queue') && r.list) {
    queue = mountQueue(panel, id, r.list,
      item => navigate(link('watch', item)),
      () => {
        queue = null;
        history.replaceState(null, '', partLink(r.p));
        syncAddress(location.hash);
        const next = panel.querySelector('.next-part');
        if (next) setLink(next,partLink(r.p+1));
      }, signal);
  }
  const tools = el('div','watchtools');
  const note = el('p','notice');
  const meta = el('div','byline');
  const owner = anchor(info.owner.name, 'https://space.bilibili.com/' + info.owner.mid);
  owner.target = '_blank';
  owner.rel = 'noopener';
  meta.append(owner, el('span','',count(info.stat.view) + ' 播放'),el('span','',new Date(info.pubdate*1000).toLocaleDateString()));
  const track = el('div','track');
  const quality = el('select');
  quality.ariaLabel = '清晰度';
  for (const [value, label] of [[80,'1080P'],[64,'720P'],[32,'480P'],[16,'360P']]) quality.add(new Option(label,value));
  quality.value = localStorage.quality || '64';
  const speed = el('select');
  speed.ariaLabel = '倍速';
  for (const v of [0.5,0.75,1,1.25,1.5,1.75,2,2.5,3]) speed.add(new Option(v+'×',v));
  speed.value = localStorage.speed || '1';
  if (!speed.value) speed.value = '1';
  speed.onchange = () => {localStorage.speed = speed.value; video.playbackRate = Number(speed.value);};
  track.append(quality, speed);
  if (info.pages.length > 1) {
    const select = el('select','parts');
    select.ariaLabel = '选集';
    info.pages.forEach((p,i) => select.add(new Option('P' + (i+1) + ' · ' + p.part,i+1)));
    select.value = r.p;
    select.onchange = () => navigate(partLink(select.value));
    track.append(select);
    if (r.p < info.pages.length) track.append(anchor('下一集',partLink(r.p+1),'pill next-part'));
  }
  const actions = el('div','actions');
  const copy = button('复制链接', async event => {
    const url = publicUrl({...r, t:event.shiftKey ? video.currentTime : 0});
    try {
      await navigator.clipboard.writeText(url);
      toast(event.shiftKey ? '已复制带播放进度的链接' : '已复制 B 站视频链接');
    } catch {
      const field = el('input','field');
      field.value = url;
      field.readOnly = true;
      field.ariaLabel = '手动复制视频链接';
      note.replaceChildren('请手动复制：',field);
      field.select();
    }
  },'pill copy-link');
  copy.title = '按住 Shift 点击，复制带当前播放进度的链接';
  actions.append(copy);
  if (enabled('queue')) actions.append(saveButton({...item,p:r.p},true,() => queue?.exit()));
  if (enabled('listen')) {
    const audio = button('只听', () => {
      video.pause();
      listen({id,p:r.p,list:queue?.order,t:video.readyState ? video.currentTime : start,
        volume:video.muted ? 0 : video.volume, rate:Number(speed.value)});
    },'pill accent listen');
    audio.prepend(icon('listen'));
    actions.append(audio);
  }
  tools.append(track,actions);
  panel.append(note,tools,el('h1','',info.title),meta);
  if (info.desc) {
    const desc = el('details');
    desc.append(el('summary','','简介'),el('p','',info.desc));
    panel.append(desc);
  }
  function optional(label, load) {
    const block = el('details');
    const body = el('div');
    block.append(el('summary','',label),body);
    block.ontoggle = async () => {
      if (!block.open || body.childElementCount) return;
      body.textContent = '正在读取…';
      try {
        const content = await load();
        if (!signal.aborted) body.replaceChildren(content);
      } catch (e) { if (!signal.aborted) body.textContent = e.message; }
    };
    panel.append(block);
  }
  if (enabled('related')) optional('相关推荐',async () => {
    const list = await request('/x/web-interface/archive/related',{bvid:id},signal);
    const grid = el('div','grid');
    grid.append(...filterVideos(playable(list),opts.blocked).slice(0,8).map(v => card(v,opts)));
    return grid;
  });
  if (enabled('comments')) optional('热门评论 · ' + count(info.stat.reply),async () => {
    const data = await request('/x/v2/reply',{type:1,oid:info.aid,sort:2,pn:1,ps:10},signal);
    const list = el('div','replies');
    for (const reply of data.replies || []) {
      list.append(el('strong','',reply.member.uname),el('p','',reply.content.message));
    }
    if (!list.childElementCount) list.textContent = '暂无评论';
    return list;
  });
  main.replaceChildren(panel);
  let lastSave = 0;
  function save() {
    if (!video.readyState || !enabled('recent')) return;
    lastSave = Date.now();
    remember('recent',{...item,p:r.p,t:video.ended ? 0 : Math.floor(video.currentTime),duration:video.duration});
  }
  function release() {
    save();
    video.onpause = video.onerror = video.ontimeupdate = video.onended = video.onloadedmetadata = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  signal.addEventListener('abort',release,{once:true});
  window.addEventListener('pagehide', release,{signal,once:true});
  video.ontimeupdate = () => { if (enabled('recent') && Date.now()-lastSave > 15000) save(); };
  video.onpause = save;
  video.onplaying = () => {
    if (note.textContent === '点击视频开始播放') note.textContent = '';
  };
  video.onended = () => {
    save();
    if (r.p < info.pages.length) navigate(partLink(r.p+1));
    else if (queue && !queue.move('next')) note.textContent = '清单已播完';
  };
  video.onvolumechange = () => {localStorage.volume = video.volume;};
  const native = $('#original');
  native.onclick = () => { native.href = original({...r,t:video.currentTime || start}); };
  signal.addEventListener('abort', () => {native.onclick = null;}, {once:true});
  function unavailable(message) {
    note.replaceChildren(message + ' ',anchor('用原版播放 ↗',original({...r,t:video.currentTime || start})));
  }
  async function stream(at, autoplay) {
    quality.disabled = true;
    note.textContent = '正在连接视频…';
    const requested = quality.value;
    try {
      const data = await request('/x/player/playurl', {bvid:id, cid:page.cid, fnval:1, qn:requested,
        platform:'html5', high_quality:1},signal);
      if (signal.aborted) return;
      if (data.durl?.length !== 1 || !data.format?.includes('mp4')) return unavailable('没有可用的单文件 MP4。');
      const source = data.durl[0];
      const urls = [source.url,...(source.backup_url || [])].filter(url => /^https?:\/\/[a-z0-9.-]+\.bilivideo\.(com|cn|net)\//i.test(url));
      if (![...quality.options].some(o => o.value === String(data.quality))) quality.add(new Option(data.format,data.quality));
      quality.value = data.quality;
      const hint = String(data.quality) !== requested ? '按 B 站实际可用清晰度播放' : '';
      video.onloadedmetadata = () => {
        if (at > 0 && at < video.duration) video.currentTime = at;
        video.playbackRate = Number(speed.value);
        note.textContent = hint;
        if (autoplay) video.play().catch(e => {
          if (e.name === 'NotAllowedError') note.textContent = '点击视频开始播放';
        });
      };
      const next = () => {
        if (!urls.length) return unavailable('视频流不可用。');
        video.src = urls.shift().replace(/^http:/,'https:');
      };
      video.onerror = next;
      next();
    } catch (e) { if (!signal.aborted) unavailable(e.message); }
    finally {quality.disabled = false;}
  }
  quality.onchange = () => {
    localStorage.quality = quality.value;
    const playing = !video.paused;
    video.pause();
    stream(video.currentTime,playing);
  };
  await stream(start,true);
}
