import {cover, link, liveRoom, original} from './catalog.js';
import {anchor, button, el, readList, toast} from './ui.js';
import {navigate} from './navigation.js';

async function api(action,signal,room,qn) {
  const tab = await chrome.tabs.getCurrent();
  signal.throwIfAborted();
  const response = await chrome.tabs.sendMessage(tab.id,{type:'light-live',action,room,qn},{frameId:0}).catch(()=>null);
  signal.throwIfAborted();
  if (!response?.data) throw new Error(response?.error || '请从轻站首页进入直播，或刷新后重试');
  return response.data;
}
function roomLink(room) { return link('live',{room}); }
function listCards(rows,grid) {
  grid.replaceChildren();
  if (grid.nextElementSibling?.classList.contains('pager')) grid.nextElementSibling.remove();
  const seen = new Set();
  const cards = [];
  for (const row of rows) {
    const id = liveRoom(row.roomid || row.room_id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    cards.push({id,row});
  }
  function renderCard({id,row}) {
    const a = anchor('',roomLink(id),'card live-card');
    const thumb = el('div','thumb');
    const url = cover(row.cover || row.user_cover || row.keyframe);
    if (url) {
      const img = el('img');
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = '';
      img.src = url;
      thumb.append(img);
    }
    thumb.append(el('span','duration',row.area_v2_name || row.area_name || '直播间'));
    a.append(thumb,el('h3','',row.title || row.uname || '房间 ' + id),el('div','meta',row.uname || '房间 ' + id));
    return a;
  }
  if (!cards.length) return grid.append(el('p','notice','暂无可显示的房间'));
  const pages = el('div','pager');
  function show(start) {
    grid.replaceChildren(...cards.slice(start,start+20).map(renderCard));
    const prev = button('上一页',()=>show(start-20),'pill');
    const next = button('下一页',()=>show(start+20),'pill');
    prev.disabled = start === 0;
    next.disabled = start+20 >= cards.length;
    pages.replaceChildren(prev,el('span','',(1+start/20)+' / '+Math.ceil(cards.length/20)),next);
    window.scrollTo(0,0);
  }
  if (cards.length > 20) grid.after(pages);
  show(0);
}
async function directory(main,r,signal,retry) {
  const head = el('div','heading');
  const form = el('form','actions room-entry');
  const input = el('input','field');
  input.placeholder = input.ariaLabel = '房间号或直播链接';
  input.required = true;
  form.append(input,el('button','pill accent','进入直播间'));
  form.onsubmit = event => {
    event.preventDefault();
    const id = liveRoom(input.value);
    if (id) navigate(roomLink(id));
    else toast('请输入房间号或 live.bilibili.com 直播链接');
  };
  head.append(el('h1','','直播'),form);
  const tabs = el('div','sources actions');
  for (const [key,title] of [['','推荐与分区'],['following','正在直播的关注'],['saved','常看房间']]) {
    const tab = anchor(title,key ? link('live',{order:key}) : '#live','pill');
    if (r.order === key) tab.ariaCurrent = 'page';
    tabs.append(tab);
  }
  const grid = el('section','grid','正在读取直播…');
  main.append(head,tabs,grid);
  if (r.order === 'saved') {
    const saved = readList('liveRooms');
    if (saved.length) listCards(saved,grid);
    else grid.textContent = '在直播间点「加入常看」，下次可直接从这里进入。';
    return;
  }
  tabs.append(button('刷新',retry,'pill'));
  try {
    if (r.order === 'following') {
      const data = await api('following',signal);
      listCards((data.rooms || data.list || []).filter(v=>Number(v.live_status) === 1),grid);
      return;
    }
    const data = await api('index',signal);
    const sections = (data.room_list || []).filter(s=>s.list?.length);
    const select = el('select');
    select.ariaLabel = '直播分区';
    select.add(new Option('全部推荐',''));
    sections.forEach((s,i)=>select.add(new Option(s.module_info?.title || '分区 '+(i+1),i)));
    tabs.append(select);
    select.onchange = () => listCards(select.value ? sections[select.value].list :
      [...(data.recommend_room_list || []),...sections.flatMap(s=>s.list)],grid);
    select.onchange();
  } catch (e) {
    if (!signal.aborted) grid.replaceWith(el('p','notice',e.message));
  }
}
async function roomPage(main,r,signal,retry) {
  const home = anchor('‹ 直播大厅','#live','pill');
  const raw = anchor('原版直播间 ↗',original(r),'pill');
  const heading = el('div','heading');
  const links = el('div','actions');
  links.append(home,raw);
  heading.append(links,el('small','','房间 ' + r.room));
  const loading = el('div','notice','正在进入直播间…');
  main.append(heading,loading);
  let info;
  try { info = await api('info',signal,r.room); }
  catch (e) {
    if (!signal.aborted) loading.replaceChildren(e.message + ' ',button('重试',retry,'pill'));
    return;
  }
  const id = liveRoom(info.room_id) || r.room;
  const title = info.title || '直播间 ' + id;
  document.title = title + ' · 轻站直播';
  const saved = button('',() => {
    const rows = readList('liveRooms');
    const next = rows.filter(v=>v.roomid !== id);
    if (rows.length === next.length) next.unshift({roomid:id,title,cover:info.user_cover || info.keyframe,area_name:info.area_name});
    localStorage.liveRooms = JSON.stringify(next.slice(0,80));
    showSaved();
  },'pill pin-room');
  function showSaved() {
    const on = readList('liveRooms').some(v=>v.roomid === id);
    saved.ariaPressed = String(on);
    saved.textContent = on ? '移出常看' : '加入常看';
  }
  showSaved();
  links.append(saved);
  const panel = el('section','watch');
  const meta = el('div','byline');
  if (info.uid) meta.append(anchor('主播空间',link('space',{mid:info.uid})));
  meta.append(el('span','',info.area_name || '直播'));
  panel.append(el('h1','',title),meta);
  loading.replaceWith(panel);
  if (info.live_status !== 1) {
    panel.append(el('p','notice',info.live_status === 2 ? '当前为轮播，可前往原版观看。' : '主播暂未开播。'),button('刷新状态',retry,'pill'));
    return;
  }
  const [{stage},{playLine,renditions,detach,delay,edge}] = await Promise.all([import('./stage.js'),import('./live-stream.js')]);
  if (signal.aborted) return;
  const layout = el('div','watch-layout live-layout');
  const side = el('section','watch-side surface');
  const video = el('video');
  video.controls = true;
  video.playsInline = true;
  video.volume = Number(localStorage.volume ?? 0.7);
  video.onvolumechange = () => {localStorage.volume = video.volume;};
  const player = stage(video,null,false,signal);
  const status = el('p','notice live-notice');
  status.setAttribute('role','status');
  const quality = el('select','live-quality');
  quality.ariaLabel = '直播清晰度';
  const tools = el('div','actions live-tools');
  const refresh = button('重新连接',()=>connect(),'pill reconnect');
  const jump = button('回到直播',()=>{
    if (!video.src || video.error) return connect();
    edge(video);
    video.play().catch(()=>{});
  },'pill');
  let messages;
  const toggle = button('直播弹幕',async () => {
    const open = layout.classList.toggle('chat-open');
    toggle.ariaPressed = String(open);
    messages?.abort();
    side.replaceChildren();
    if (!open) return;
    messages = new AbortController();
    const scope = AbortSignal.any([messages.signal,signal]);
    const {chat} = await import('./live-chat.js');
    if (!scope.aborted) chat(side,id,scope,api);
  },'pill chat-toggle');
  tools.append(quality,jump,refresh,toggle);
  panel.prepend(player,tools,status);
  panel.replaceWith(layout);
  layout.append(panel,side);
  let task;
  const say = text => { status.textContent = text; };
  const stop = () => { task?.abort(); detach(video); };
  signal.addEventListener('abort',stop,{once:true});
  window.addEventListener('pagehide',()=>{stop(); messages?.abort();},{signal,once:true});
  let qn = Number(localStorage.liveQuality) || 150;
  quality.onchange = () => {
    qn = Number(quality.value);
    localStorage.liveQuality = qn;
    connect();
  };
  async function connect() {
    stop();
    if (signal.aborted) return;
    task = new AbortController();
    const scope = task.signal;
    let failures = 0, reason;
    quality.disabled = true;
    say('正在连接直播…');
    while (!scope.aborted && failures < 4) {
      try {
        const data = await api('play',scope,id,qn);
        const options = renditions(data);
        if (!options) return say(data.live_status !== 1 ? '直播已结束' : '此房间需要在原站验证或观看');
        if (!options.sources.length || !window.MediaSource) return say('此房间没有支持的 AVC 分片流，请用原版观看。');
        quality.replaceChildren(...Array.from(options.levels,([value,label])=>new Option(label,value)));
        quality.value = options.current;
        quality.disabled = false;
        for (const url of options.sources) {
          const start = performance.now();
          const playing = () => say(options.current === qn ? '直播中' : '直播中 · 按房间可用清晰度播放');
          video.addEventListener('playing',playing,{signal:scope});
          try { await playLine(video,url,scope,say); }
          catch (e) {
            if (scope.aborted) return;
            if (performance.now()-start > 30000) failures = 0;
            failures++;
            reason = e.message;
          } finally { video.removeEventListener('playing',playing); }
          if (failures >= 4) break;
          say('连接中断，正在切换线路…');
        }
      } catch (e) {
        if (scope.aborted) return;
        // A rejected room/API request is not a broken CDN. Wait for a
        // deliberate retry rather than repeatedly asking a restricted API.
        return say(e.message + '。请稍后重新连接或切换原版。');
      }
      if (failures < 4) {
        say('正在重新连接…');
        await delay(failures*1200,scope).catch(()=>{});
      }
    }
    if (!scope.aborted) say('直播暂不可用：' + reason + '。请重新连接或切换原版。');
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
  if (r.room) return roomPage(main,r,signal,retry);
  return directory(main,r,signal,retry);
}
