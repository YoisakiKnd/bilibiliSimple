import {stage} from './stage.js';
import {player} from './dash-player.js';
import {timedText} from './timestamps.js';
import {request} from './bili.js';
import {mountQueue} from './queue.js';
import {normalize, link, original, publicUrl, playable, filterVideos, validId} from './catalog.js';
import {navigate, setLink, syncAddress} from './navigation.js';
import {$, anchor, el, button, icon, count, time, card, saveButton, readList, remember, listen, toast} from './ui.js';

// The same document handles part, season and queue navigation. A deadline
// survives these transitions, but not a reload, new tab or a mode handoff.
let sleepUntil = 0, minutes = 0;

function menu(name,cls,options = [],value) {
  const select = el('select',cls);
  select.ariaLabel = select.title = name;
  for (const [key,label] of options) select.add(new Option(label,key));
  if (value != null) select.value = value;
  if (select.selectedIndex < 0 && select.length) select.selectedIndex = 0;
  return select;
}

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
  const historyEnabled = () => enabled('recent') && localStorage.privateMode !== 'on';
  const recent = historyEnabled() && readList('recent').find(x => x.id === id && x.p === r.p);
  const start = r.fromCloud || r.explicitTime ? r.t : r.t || recent?.t || 0;
  const video = el('video');
  video.controls = true;
  video.playsInline = true;
  const volume = Number(localStorage.volume ?? 0.7);
  video.volume = volume >= 0 && volume <= 1 ? volume : 0.7;
  const title = info.pages.length > 1 ? 'P' + r.p + ' · ' + page.part : info.title;
  document.title = title + ' · 轻站';
  const panel = el('section','watch');
  const entries = [];
  const seen = new Set();
  for (const section of info.ugc_season?.sections || []) {
    for (const ep of section.episodes || []) {
      const bv = ep.bvid || ep.arc?.bvid;
      if (!validId(bv) || seen.has(bv)) continue;
      seen.add(bv);
      entries.push({title:ep.title || ep.arc?.title || bv,bv,section:section.title || '',duration:ep.arc?.duration});
    }
  }
  const current = entries.findIndex(v=>v.bv===id);
  let queue;
  function partLink(p) {
    return link('watch', queue ? {id,p,list:queue.order} : {id,p});
  }
  function move(direction) {
    const p = r.p + direction;
    if (info.pages[p-1]) return navigate(partLink(p));
    if (queue) {
      if (!queue.move(direction > 0 ? 'next' : 'prev')) note.textContent = direction > 0 ? '清单已播完' : '已是清单第一条';
      return;
    }
    const next = current >= 0 && entries[current+direction];
    if (next) navigate(link('watch',{id:next.bv}));
    else if (current >= 0) note.textContent = direction > 0 ? '合集已播完' : '已是合集第一集';
  }
  const screen = stage(video,page.cid,enabled('danmaku'),signal,move);
  panel.append(screen);
  if (r.list && (enabled('queue') || r.list.endsWith(':batch'))) {
    queue = mountQueue(panel, id, r.list,
      item => navigate(link('watch', item)),
      () => {
        queue = null;
        history.replaceState(null, '', partLink(r.p));
        syncAddress(location.hash);
        const next = panel.querySelector('.next-part');
        if (next) setLink(next,partLink(r.p+1));
        const season = panel.querySelector('.next-season');
        if (season) season.hidden = false;
      }, signal);
  }
  const tools = el('div','watchtools');
  const note = el('p','notice');
  note.setAttribute('role','status');
  const meta = el('div','byline');
  const owner = anchor(info.owner.name, link('space',{mid:info.owner.mid}));
  meta.append(owner, el('span','',count(info.stat.view) + ' 播放'),el('span','',count(info.stat.danmaku || 0) + ' 弹幕'),el('span','',new Date(info.pubdate*1000).toLocaleDateString()));
  const track = el('div','track');
  const quality = menu('清晰度','watch-quality');
  const speed = menu('倍速','watch-speed',[0.5,0.75,1,1.25,1.5,1.75,2,2.5,3].map(v=>[v,v+'×']));
  speed.value = localStorage.speed || '1';
  if (!speed.value) speed.value = '1';
  speed.onchange = () => {localStorage.speed = speed.value; video.playbackRate = Number(speed.value);};
  const audio = menu('音质','watch-audio');
  const codec = menu('编码偏好','watch-codec',[
    ['auto','自动 · 优先硬解'],['avc','优先 AVC'],['hevc','优先 HEVC'],['av1','优先 AV1'],['mp4','兼容 MP4']
  ],localStorage.watchCodec);
  const format = el('small','watch-format');
  const playback = player(video,{id,cid:page.cid,route:r,start,quality,audio,codec,speed,note,format});
  const mode = menu('播放模式','watch-mode',[['next','顺序连播'],['loop','单集循环'],['stop','播完暂停']],localStorage.watchMode);
  mode.onchange = () => {localStorage.watchMode = mode.value; describe();};
  const sleep = menu('定时暂停','watch-sleep',[[0,'关闭'],['end','本集结束'],...[15,30,45,60,90,120].map(v=>[v,v+' 分钟'])],minutes);
  let timer;
  function describe() {
    const timed = sleep.value !== '0';
    configure.textContent = timed ? '已定时' : mode.value === 'next' ? '播放设置' : mode.selectedOptions[0].text;
    configure.title = '播放设置 · '+mode.selectedOptions[0].text+(timed ? ' · '+(sleepUntil ? sleep.title : '本集结束暂停') : '');
  }
  function arm() {
    clearTimeout(timer);
    if (!sleepUntil) return describe();
    sleep.title = '将在 '+new Date(sleepUntil).toLocaleTimeString()+' 暂停';
    describe();
    timer = setTimeout(()=>{
      playback.pause();
      sleep.value = '0';
      sleep.onchange();
      note.textContent = '已定时暂停';
    },Math.max(0,sleepUntil-Date.now()));
  }
  sleep.onchange = () => {
    minutes = Number(sleep.value) || 0;
    sleepUntil = minutes ? Date.now()+minutes*60000 : 0;
    sleep.title = '定时暂停';
    arm();
  };
  const settings = el('div','play-options');
  settings.hidden = true;
  for (const field of [mode,sleep,codec,audio]) {
    const label = el('label');
    label.append(field.ariaLabel,field);
    settings.append(label);
  }
  settings.append(format,button('重新连接',()=>playback.connect(),'watch-reconnect'));
  const configure = button('播放设置',()=>{
    settings.hidden = !settings.hidden;
    configure.ariaExpanded = String(!settings.hidden);
  },'play-config');
  configure.ariaExpanded = 'false';
  configure.ariaLabel = '播放设置';
  screen.querySelector('.stage-wide').before(quality,speed,configure);
  screen.append(settings,note);
  if (info.pages.length > 1) {
    const select = el('select','parts');
    select.ariaLabel = '选集';
    info.pages.forEach((p,i) => select.add(new Option('P' + (i+1) + ' · ' + p.part,i+1)));
    select.value = r.p;
    select.onchange = () => navigate(partLink(select.value));
    track.append(select);
    if (r.p < info.pages.length) track.append(anchor('下一集',partLink(r.p+1),'pill next-part'));
  }
  if (r.p === info.pages.length && current >= 0 && entries[current+1]) {
    const next = anchor('合集下一集',link('watch',{id:entries[current+1].bv}),'pill next-season');
    next.title = entries[current+1].title;
    next.hidden = !!queue;
    track.append(next);
  }
  const actions = el('div','actions');
  const copy = button('复制链接', async event => {
    const url = publicUrl({...r, t:event.shiftKey ? playback.position() : 0});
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
  if (enabled('queue')) actions.append(saveButton({...item,p:r.p},true,() => {
    if (!queue?.order.includes(':')) queue?.exit();
  }));
  if (enabled('listen')) {
    const handoff = button('只听', () => {
      playback.pause();
      listen({id,p:r.p,list:queue?.order,t:playback.position(),
        volume:video.muted ? 0 : video.volume, rate:Number(speed.value)});
    },'pill accent listen');
    handoff.prepend(icon('listen'));
    actions.append(handoff);
  }
  tools.append(track,actions);
  panel.append(tools,el('h1','',info.title),meta);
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
  if (entries.length) tab('collection','合集',body => {
    body.append(el('h2','',info.ugc_season.title));
    const list = el('div','collection-list');
    const search = el('input','field');
    search.type = 'search';
    search.placeholder = search.ariaLabel = '搜索合集';
    body.append(search,list);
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
    const start = Math.max(0,Math.floor(current/30)*30);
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
    if (!video.readyState || !Number.isFinite(video.duration) || !historyEnabled()) return;
    lastSave = Date.now();
    remember('recent',{...item,p:r.p,t:video.ended ? 0 : Math.floor(video.currentTime),duration:video.duration,at:lastSave});
  }
  function release(event) {
    clearTimeout(timer);
    if (event.type === 'pagehide' || !location.hash.startsWith('#watch?')) minutes = sleepUntil = 0;
    video.onpause = video.ontimeupdate = video.onended = video.onvolumechange = null;
    try { save(); } finally { playback.stop(); }
  }
  signal.addEventListener('abort',release,{once:true});
  window.addEventListener('pagehide',release,{signal,once:true});
  video.ontimeupdate = () => { if (Date.now()-lastSave > 15000) save(); };
  video.onpause = save;
  video.onended = () => {
    save();
    if (sleep.value === 'end' || (sleepUntil && sleepUntil <= Date.now())) {
      sleep.value = '0';
      sleep.onchange();
      note.textContent = '已定时暂停';
    } else if (mode.value === 'loop') {
      video.currentTime = 0;
      video.play().catch(()=>{});
    } else if (mode.value === 'next') move(1);
  };
  video.onvolumechange = () => {localStorage.volume = video.volume;};
  const native = $('#original');
  native.onclick = () => { native.href = original({...r,t:playback.position()}); };
  signal.addEventListener('abort', () => {native.onclick = null;}, {once:true});
  arm();
  await playback.connect();
}
