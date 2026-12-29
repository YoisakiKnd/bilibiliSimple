import {cover, link, liveRoom, original} from './catalog.js';
import {anchor, button, count, el, icon, readList} from './ui.js';
import {opts} from './shell.js';
import {api, plain, record, rooms} from './live-data.js';

function sidebar(layout,tools,id,player,video,signal) {
  const side = el('section','watch-side surface');
  const tabs = el('div','watch-tabs');
  const messages = el('div','live-messages');
  const list = el('div','watch-pane live-list');
  side.append(tabs,messages,list);
  layout.append(side);
  let selected = '', request, update, loading;
  const toggle = button('直播弹幕',()=>open(selected ? '' : 'chat'),'pill chat-toggle');
  toggle.ariaPressed = 'false';
  tools.append(toggle);
  const indicator = el('small');
  const overlay = button('画面弹幕',()=>{
    overlay.ariaPressed = String(overlay.ariaPressed !== 'true');
    sync();
  },'live-overlay-toggle');
  overlay.prepend(icon('danmaku'));
  overlay.ariaPressed = 'false';
  player.querySelector('.stage-bar').prepend(overlay,indicator);
  for (const [key,label] of [['chat','弹幕'],['following','我的关注'],['saved','常看']]) {
    const tab = button(label,()=>open(key));
    tab.value = key;
    tabs.append(tab);
  }
  const close = button('收起',()=>open(''));
  tabs.append(close);
  async function sync() {
    if (!update && (selected === 'chat' || overlay.ariaPressed === 'true')) {
      loading ||= import('./live-chat.js');
      const {chat} = await loading;
      if (signal.aborted) return;
      update ||= chat(messages,id,signal,api,player,video,opts.modules.interact !== false,indicator);
    }
    update?.(selected === 'chat',overlay.ariaPressed === 'true');
  }
  async function open(key) {
    selected = key;
    request?.abort();
    layout.classList.toggle('chat-open',!!key);
    toggle.ariaPressed = String(!!key);
    toggle.textContent = key ? '收起侧栏' : '直播弹幕';
    for (const tab of tabs.children) tab.ariaPressed = String(!!key && tab.value === key);
    list.hidden = !key || key === 'chat';
    messages.hidden = key !== 'chat';
    sync();
    if (list.hidden) return;
    request = new AbortController();
    const scope = AbortSignal.any([signal,request.signal]);
    list.textContent = '正在加载…';
    try {
      const data = key === 'saved' ? {rooms:readList('liveRooms')} : await api('following',scope);
      list.replaceChildren();
      for (const row of rooms(data.rooms || data.list || []).slice(0,20)) {
        const item = anchor('',link('live',{room:row.roomid}),'episode');
        if (row.roomid === id) item.ariaCurrent = 'true';
        const state = row.live_status == null ? '常看' : Number(row.live_status) === 1 ? '直播中' : Number(row.live_status) === 2 ? '轮播' : '未开播';
        item.append(el('span','',state),el('span','',row.uname || row.title || '房间 '+row.roomid));
        item.title = row.title;
        list.append(item);
      }
      if (!list.childElementCount) list.append(el('p','notice','暂无房间'));
      list.append(anchor('查看全部 →',link('live',{order:key}),'pill'));
    } catch (e) { if (!scope.aborted) list.textContent = e.message; }
  }
  toggle.disabled = overlay.disabled = true;
  return enabled => {
    toggle.disabled = overlay.disabled = !enabled;
    if (!enabled) {
      overlay.ariaPressed = 'false';
      open('');
    }
  };
}
function profile(info,row,signal) {
  const meta = el('div','byline live-profile');
  const uid = String(info.uid);
  const valid = /^[1-9]\d{0,19}$/.test(uid);
  const name = valid ? anchor(row.uname || '主播空间',link('space',{mid:uid})) : el('span','',row.uname);
  const details = el('span');
  meta.append(name,el('span','',row.area_name || '直播'));
  if (info.live_status === 1 && /^\d{4}-\d\d-\d\d \d\d:\d\d/.test(info.live_time)) meta.append(el('span','',info.live_time.slice(5,16)+' 开播'));
  if (info.online > 0) meta.append(el('span','',count(info.online)+' 人气'));
  if (!valid) return meta;
  meta.append(details);
  api('master',signal,null,{uid}).then(data=>{
    if (data.info?.uname) row.uname = name.textContent = plain(data.info.uname);
    const avatar = cover(data.info?.face,96);
    if (avatar) {
      const img = el('img');
      img.alt = '';
      img.src = avatar.split('@')[0]+'@80w_80h_1c.webp';
      name.prepend(img);
    }
    if (Number.isFinite(data.follower_num)) details.textContent = count(data.follower_num)+' 粉丝';
    if (data.room_news?.content) meta.append(el('span','live-news','公告 · '+plain(data.room_news.content).slice(0,500)));
  }).catch(()=>{}); // Optional metadata must never hold up playback.
  return meta;
}
async function roomPage(main,r,signal,retry) {
  const home = anchor('‹ 直播大厅','#live','pill');
  const raw = anchor('原版直播间 ↗',original(r),'pill');
  const heading = el('div','heading live-heading');
  const links = el('div','actions');
  links.append(home,raw);
  const roomState = el('small','','房间 ' + r.room);
  heading.append(links,roomState);
  const loading = el('div','notice','正在进入直播间…');
  main.append(heading,loading);
  let info;
  try { info = await api('info',signal,r.room); }
  catch (e) {
    if (!signal.aborted) loading.replaceChildren(e.message + ' ',button('重试',retry,'pill'));
    return;
  }
  const id = liveRoom(info.room_id) || r.room;
  const title = plain(info.title) || '直播间 ' + id;
  const row = {roomid:id,title,uname:plain(info.uname),cover:info.user_cover || info.keyframe,area_name:info.area_name};
  document.title = title + ' · 轻站直播';
  const saved = button('',() => {
    const rows = readList('liveRooms');
    const next = rows.filter(v=>String(v.roomid) !== id);
    if (rows.length === next.length) record('liveRooms',row);
    else localStorage.liveRooms = JSON.stringify(next);
    showSaved();
  },'pill pin-room');
  function showSaved() {
    const on = readList('liveRooms').some(v=>String(v.roomid) === id);
    saved.ariaPressed = String(on);
    saved.textContent = on ? '移出常看' : '加入常看';
  }
  showSaved();
  links.append(saved);
  const panel = el('section','watch');
  panel.append(el('h1','',title),profile(info,row,signal));
  const description = plain(info.description);
  if (description) {
    const about = el('details','notice live-about');
    about.append(el('summary','','直播间简介'),el('p','',description.slice(0,2000)));
    panel.append(about);
  }
  loading.replaceWith(panel);
  const {restricted,playLine,renditions,detach,delay,edge,catchUp} = await import('./live-stream.js');
  if (signal.aborted) return;
  if (info.live_status !== 1 || restricted(info)) {
    const message = restricted(info) ? '此房间需要在原版验证或观看。' : info.live_status === 2 ? '当前为轮播，可前往原版观看。' : '主播暂未开播。';
    panel.prepend(el('p','notice live-idle',message),button('刷新状态',retry,'pill'));
    return;
  }
  const {stage} = await import('./stage.js');
  if (signal.aborted) return;
  const layout = el('div','watch-layout live-layout');
  const video = el('video');
  video.controls = true;
  video.playsInline = true;
  video.volume = Math.min(1,Math.max(0,Number(localStorage.volume ?? 0.7) || 0));
  video.addEventListener('volumechange',()=>{localStorage.volume = video.volume;},{signal});
  video.addEventListener('playing',()=>record('liveHistory',row),{signal,once:true});
  const player = stage(video,null,false,signal);
  const status = el('p','notice live-notice');
  status.setAttribute('role','status');
  const quality = el('select','live-quality');
  quality.ariaLabel = '直播清晰度';
  const line = el('select','live-line');
  line.ariaLabel = '直播线路';
  const tools = el('div','actions live-tools');
  const refresh = button('重新连接',()=>connect(),'pill reconnect');
  const jump = button('回到直播',()=>{
    if (!video.src || video.error) return connect();
    edge(video);
    video.play().catch(()=>{});
  },'pill');
  const auto = button('自动追赶',()=>{
    localStorage.liveCatchup = localStorage.liveCatchup === 'off' ? 'on' : 'off';
    auto.ariaPressed = String(localStorage.liveCatchup !== 'off');
    catchUp(video,localStorage.liveCatchup !== 'off');
  },'pill live-catchup');
  auto.ariaPressed = String(localStorage.liveCatchup !== 'off');
  auto.title = '缓冲积压时轻微加速，落后过多时回到直播附近';
  const stats = el('small','live-stats');
  tools.append(quality,line,jump,auto,refresh);
  panel.prepend(player,tools,status);
  panel.replaceWith(layout);
  layout.append(panel);
  const enableChat = sidebar(layout,tools,id,player,video,signal);
  tools.append(stats);
  let task,waiting=false,paused=false;
  const say = text => { status.textContent = text; };
  video.addEventListener('pause',()=>{
    if (video.readyState && video.paused && !task?.signal.aborted) {
      paused = true;
      say('已暂停 · 继续播放将回到直播附近');
    }
  },{signal});
  const stop = () => {
    task?.abort();
    if (video.src) detach(video);
    stats.textContent = '';
  };
  signal.addEventListener('abort',stop,{once:true});
  window.addEventListener('offline',()=>{
    if (!task || task.signal.aborted) return;
    paused = !!video.src && video.readyState > 0 && video.paused;
    waiting = true;
    stop();
    say('网络已断开，等待恢复…');
  },{signal});
  window.addEventListener('online',()=>{ if (waiting) connect(paused); },{signal});
  let qn = Number(localStorage.liveQuality) || 150;
  quality.onchange = () => {
    qn = Number(quality.value);
    localStorage.liveQuality = qn;
    connect(video.paused && !!video.readyState);
  };
  line.onchange = () => {
    if (line.value) localStorage.liveLine = line.value;
    else localStorage.removeItem('liveLine');
    connect(video.paused && !!video.readyState);
  };
  async function connect(startPaused=false) {
    stop();
    if (signal.aborted) return;
    waiting = !navigator.onLine;
    paused = startPaused;
    if (waiting) return say('网络已断开，等待恢复…');
    task = new AbortController();
    const scope = task.signal;
    let failures = 0, reason;
    quality.disabled = line.disabled = true;
    say('正在连接直播…');
    const finish = text => { task.abort(); stats.textContent = ''; say(text); };
    while (!scope.aborted && failures < 4) {
      try {
        const data = await api('play',scope,id,{qn});
        const options = renditions(data);
        enableChat(!!options);
        roomState.textContent = '房间 '+id+(data.live_status === 1 ? ' · 直播中' : ' · 已下播');
        if (!options) return finish(data.live_status !== 1 ? '直播已结束' : '此房间需要在原站验证或观看');
        if (!options.sources.length || !window.MediaSource) return finish('没有支持的 fMP4 直播流。仅 FLV、TS 或受限的房间请用原版观看。');
        quality.replaceChildren(...Array.from(options.levels,([value,label])=>new Option(label,value)));
        quality.value = options.current;
        quality.disabled = !options.levels.size;
        const lines = [...new Set(options.sources.map(url=>new URL(url).hostname))];
        const preferred = localStorage.liveLine;
        line.replaceChildren(new Option('自动线路',''),...lines.map((host,i)=>new Option('线路 '+(i+1),host)));
        line.value = lines.includes(preferred) ? preferred : '';
        line.disabled = false;
        const rank = url => Number(new URL(url).hostname === preferred);
        for (const url of options.sources.sort((a,b)=>rank(b)-rank(a))) {
          const start = performance.now();
          const number = lines.indexOf(new URL(url).hostname)+1;
          const playing = () => {
            paused = false;
            say('直播中 · 线路 '+number+' · '+options.codec.toUpperCase()+(options.current === qn ? '' : ' · 按房间可用清晰度播放'));
          };
          const report = ahead => { stats.textContent = '缓冲 '+ahead.toFixed(1)+' 秒'+(video.playbackRate === 1.05 ? ' · 追赶中' : ''); };
          video.addEventListener('playing',playing,{signal:scope});
          try { await playLine(video,url,scope,say,{type:options.type,report,paused}); }
          catch (e) {
            if (scope.aborted) return;
            if (e.restricted || e.ended) {
              enableChat(false);
              if (e.ended) roomState.textContent = '房间 '+id+' · 直播流已结束';
              return finish(e.message);
            }
            if (performance.now()-start > 30000) failures = 0;
            failures++;
            reason = e.message;
          } finally { video.removeEventListener('playing',playing); }
          if (failures >= 4) break;
          say('连接中断，正在切换线路…');
        }
      } catch (e) {
        if (scope.aborted) return;
        return finish(e.message + '。请稍后重新连接或切换原版。');
      }
      if (failures < 4) {
        say('正在重新连接…');
        await delay(failures*1200,scope).catch(()=>{});
      }
    }
    if (!scope.aborted) finish('直播暂不可用：' + reason + '。请重新连接或切换原版。');
  }
  connect();
}
export async function live(main,r,signal,retry) {
  for (const name of ['watch','live']) {
    if (document.querySelector('link[href="'+name+'.css"]')) continue;
    const style = el('link');
    style.rel = 'stylesheet';
    style.href = name+'.css';
    document.head.append(style);
  }
  const page = new AbortController();
  const scope = AbortSignal.any([signal,page.signal]);
  window.addEventListener('pagehide',()=>page.abort(),{signal,once:true});
  if (r.room) return roomPage(main,r,scope,retry);
  const {directory} = await import('./live-directory.js');
  if (!scope.aborted) return directory(main,r,scope,retry);
}
