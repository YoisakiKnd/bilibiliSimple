import {stage} from './stage.js';
import {timedText} from './timestamps.js';
import {request} from './bili.js';
import {mountQueue} from './queue.js';
import {normalize, link, original, publicUrl, playable, filterVideos, validId} from './catalog.js';
import {navigate, setLink, syncAddress} from './navigation.js';
import {$, anchor, el, button, icon, count, time, card, saveButton, readList, remember, listen, toast} from './ui.js';

export async function watch(main, r, opts, signal) {
  if (!document.querySelector('link[href="watch.css"]')) {
    const css = el('link');
    css.rel = 'stylesheet';
    css.href = 'watch.css';
    document.head.append(css);
  }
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
  const start = r.fromCloud ? r.t : r.t || recent?.t || 0;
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
  panel.append(stage(video,page.cid,enabled('danmaku'),signal));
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
  const owner = anchor(info.owner.name, link('space',{mid:info.owner.mid}));
  meta.append(owner, el('span','',count(info.stat.view) + ' 播放'),el('span','',count(info.stat.danmaku || 0) + ' 弹幕'),el('span','',new Date(info.pubdate*1000).toLocaleDateString()));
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
  if (enabled('interact')) {
    const {videoActions} = await import('./interact.js');
    if (signal.aborted) return;
    videoActions(panel,info,page.cid,video,opts,signal);
  }
  if (enabled('captions')) {
    const captions = button('字幕',async () => {
      captions.disabled = true;
      try {
        const {chooseCaptions} = await import('./captions.js');
        await chooseCaptions(captions,video,info.aid,page.cid,signal);
      } catch (e) { if (!signal.aborted) toast(e.message); }
      finally { captions.disabled = false; }
    },'captions');
    panel.querySelector('.stage-wide').before(captions);
  }
  const layout = el('div','watch-layout');
  const side = el('section','watch-side surface');
  const tabs = el('div','watch-tabs');
  side.append(tabs);
  // Keep one page per tab when switching, and let the route abort all work.
  function tab(key,label,init) {
    const body = el('div','watch-pane ' + key);
    const toggle = button(label,open,'tab-' + key);
    toggle.ariaPressed = 'false';
    body.hidden = true;
    let loaded = false;
    async function open() {
      for (const tab of tabs.children) tab.ariaPressed = String(tab === toggle);
      for (const pane of side.querySelectorAll('.watch-pane')) pane.hidden = pane !== body;
      if (loaded) return;
      loaded = true;
      body.replaceChildren();
      try { await init(body); }
      catch (e) {
        if (signal.aborted) return;
        loaded = false;
        body.replaceChildren(el('p','reply-note',e.message),button('重试',open,'pill'));
      }
    }
    tabs.append(toggle);
    side.append(body);
    return open;
  }
  const intro = tab('info','简介',body => {
    const stats = el('div','stats');
    for (const [key,label] of [['like','点赞'],['coin','投币'],['favorite','收藏'],['share','分享']]) {
      if (info.stat[key] == null) continue;
      const stat = el('div');
      stat.append(el('strong','',count(info.stat[key])),el('span','',label));
      stats.append(stat);
    }
    if (stats.childElementCount) body.append(stats);
    if (info.pages.length > 1) {
      const heading = el('div','parts-heading');
      const search = el('input','field');
      search.type = 'search';
      search.placeholder = '搜索分 P';
      search.ariaLabel = '搜索分 P';
      heading.append(el('strong','','选集 · ' + r.p + '/' + info.pages.length),search);
      const list = el('div','episode-list');
      const episodes = info.pages.map((p,i) => ({p:i+1,title:p.part,duration:p.duration}));
      function show(offset) {
        const q = search.value.trim().toLowerCase();
        const results = q ? episodes.filter(v => ('p'+v.p+' '+v.title).toLowerCase().includes(q)) : episodes;
        list.replaceChildren();
        if (!results.length) list.append(el('p','reply-note','没有匹配的分 P'));
        if (offset) list.append(button('前 30 集',() => show(offset-30),'episode-page'));
        for (const item of results.slice(offset,offset+30)) {
          const a = button('',() => navigate(partLink(item.p)),'episode');
          a.title = item.title;
          a.append(el('span','','P'+item.p),el('span','',item.title));
          if (item.duration) a.append(el('small','',time(item.duration)));
          if (item.p === r.p) a.ariaCurrent = 'true';
          list.append(a);
        }
        if (offset+30 < results.length) list.append(button('后 30 集',() => show(offset+30),'episode-page'));
        list.scrollTop = 0;
      }
      const initial = Math.floor((r.p-1)/30)*30;
      search.oninput = () => show(search.value.trim() ? 0 : initial);
      body.append(heading,list);
      show(initial);
      const selected = list.querySelector('[aria-current]');
      if (selected) list.scrollTop = selected.offsetTop - list.clientHeight/3;
    }
    if (info.desc) body.append(el('strong','desc-label','视频简介'),timedText(info.desc,video));
    else if (!body.childElementCount) body.append(el('p','reply-note','暂无简介'));
  });
  if (info.ugc_season?.sections?.length) tab('collection','合集',body => {
    body.append(el('h2','',info.ugc_season.title));
    const list = el('div','collection-list');
    const search = el('input','field');
    search.type = 'search';
    search.placeholder = search.ariaLabel = '搜索合集';
    body.append(search,list);
    const entries = [];
    for (const section of info.ugc_season.sections) {
      for (const ep of section.episodes || []) {
        const bv = ep.bvid || ep.arc?.bvid;
        if (!validId(bv)) continue;
        const title = ep.title || ep.arc?.title || bv;
        entries.push({title,bv,section:section.title || '',duration:ep.arc?.duration});
      }
    }
    function show(offset) {
      const q = search.value.trim().toLowerCase();
      const results = q ? entries.filter(v=>(v.section+' '+v.title).toLowerCase().includes(q)) : entries;
      list.replaceChildren();
      if (!results.length) list.append(el('p','reply-note','没有匹配的投稿'));
      if (offset) list.append(button('前 30 条',()=>show(offset-30),'episode-page'));
      let last;
      results.slice(offset,offset+30).forEach(({title,bv,section,duration},i)=>{
        if (section && section !== last) list.append(el('p','reply-note',section));
        last = section;
        const a = anchor('',link('watch',{id:bv}),'episode');
        a.title = title;
        a.append(el('span','',offset+i+1),el('span','',title));
        if (duration) a.append(el('small','',time(duration)));
        if (id === bv) a.ariaCurrent = 'true';
        list.append(a);
      });
      if (offset+30 < results.length) list.append(button('后 30 条',()=>show(offset+30),'episode-page'));
      body.scrollTop = 0;
    }
    const start = Math.max(0,Math.floor(entries.findIndex(v=>v.bv===id)/30)*30);
    search.oninput = () => show(search.value.trim() ? 0 : start);
    show(start);
  });
  if (enabled('comments')) tab('comments','评论 ' + count(info.stat.reply || 0),async body => {
    const {discussion} = await import('./discussion.js');
    if (!signal.aborted) discussion(body,info,video,signal,enabled('interact'));
  });
  if (enabled('related')) tab('related','相关推荐',async body => {
    body.textContent = '正在读取…';
    const list = await request('/x/web-interface/archive/related',{bvid:id},signal);
    if (signal.aborted) return;
    const items = filterVideos(playable(list),opts.blocked).slice(0,16);
    body.replaceChildren(...items.map(v => card(v,opts)));
    if (!items.length) body.textContent = '暂无相关推荐';
  });
  layout.append(panel,side);
  main.replaceChildren(layout);
  intro();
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
  function unavailable(message,at,autoplay) {
    video.onerror = null;
    const retry = button('重新连接',()=>stream(at,autoplay),'pill video-retry');
    note.replaceChildren(message + ' ',retry,' ',anchor('用原版播放 ↗',original({...r,t:at})));
  }
  async function stream(at, autoplay) {
    if (signal.aborted) return;
    video.onerror = video.onloadedmetadata = null;
    quality.disabled = true;
    note.textContent = '正在连接视频…';
    const requested = quality.value;
    try {
      const data = await request('/x/player/playurl', {bvid:id, cid:page.cid, fnval:1, qn:requested,
        platform:'html5', high_quality:1},signal);
      if (signal.aborted) return;
      if (data.durl?.length !== 1 || !data.format?.includes('mp4')) return unavailable('没有可用的单文件 MP4。',at,autoplay);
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
      const next = event => {
        if (event && video.currentTime > 0) {
          at = video.currentTime;
          if (!video.error) autoplay = !video.paused;
        }
        if (!urls.length) return unavailable('视频流不可用。',at,autoplay);
        video.src = urls.shift().replace(/^http:/,'https:');
      };
      video.onerror = next;
      next();
    } catch (e) { if (!signal.aborted) unavailable(e.message,at,autoplay); }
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
