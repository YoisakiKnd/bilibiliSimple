import {link,liveRoom} from './catalog.js';
import {request} from './bili.js';
import {anchor, button, el, readList, toast} from './ui.js';
import {navigate} from './navigation.js';
import {api, hasMore, rooms, sectionParent} from './live-data.js';

const roomLink = room => link('live',{room});
function renderCard(row) {
  const a = anchor('',roomLink(row.roomid),'card live-card');
  const thumb = el('div','thumb');
  if (row.cover) {
    const img = el('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = '';
    img.src = row.cover;
    thumb.append(img);
  }
  thumb.append(el('span','duration',row.area_name || '直播间'));
  if (row.live_status != null) {
    const state = Number(row.live_status);
    thumb.append(el('span','room-state' + (state === 1 ? ' on' : ''),state === 1 ? '直播中' : state === 2 ? '轮播' : '未开播'));
  }
  const meta = el('div','meta');
  meta.append(el('span','author',row.uname || '房间 ' + row.roomid));
  if (row.at) meta.append(el('span','',new Date(row.at).toLocaleDateString()));
  else if (row.watched) meta.append(el('span','',row.watched+' 看过'));
  a.title = row.title || row.uname || '房间 ' + row.roomid;
  a.append(thumb,el('h3','',a.title),meta);
  return a;
}
// Index and local lists are snapshotted once and paged without additional
// requests. Area, account and search pages use the server's own pagination.
function listCards(rows,grid,empty='暂无可显示的房间',remote=false) {
  if (!remote && grid.nextElementSibling?.classList.contains('pager')) grid.nextElementSibling.remove();
  const cards = rooms(rows);
  if (!cards.length) return grid.replaceChildren(el('p','notice',empty));
  if (remote) return grid.replaceChildren(...cards.map(renderCard));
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
function pager(grid,page,more,params) {
  if (page === 1 && !more) return;
  const bar = el('div','pager');
  const target = page => link('live',{...params,page});
  if (page > 1) bar.append(anchor('上一页',target(page-1),'pill'));
  bar.append(el('span','','第 '+page+' 页'));
  if (more && page < 1000) bar.append(anchor('下一页',target(page+1),'pill next'));
  grid.after(bar);
}
function localRooms(tabs,grid,history) {
  const key = history ? 'liveHistory' : 'liveRooms';
  const saved = readList(key);
  listCards(saved,grid,history ? '开始播放后，这里会保留最近看过的直播间。' : '在直播间点「加入常看」，下次可直接从这里进入。');
  if (!history) return;
  tabs.append(el('small','',localStorage.privateMode === 'on' ? '无痕模式 · 不新增记录' : '仅保存在本机'));
  if (!saved.length) return;
  const clear = button('清空直播记录',()=>{
    const actions = el('div','actions');
    const cancel = button('取消',()=>actions.replaceWith(clear),'pill');
    const confirm = button('确认清空本机直播记录',()=>{
      localStorage.removeItem(key);
      listCards([],grid,'已清空直播记录');
      actions.remove();
    },'pill');
    actions.append(cancel,confirm);
    clear.replaceWith(actions);
    cancel.focus();
  },'pill');
  tabs.append(clear);
}
function indexRows(data) {
  return [...(data.recommend_room_list || []),...(data.room_list || []).flatMap(s=>s.list || [])];
}
function recommendations(data,tabs,grid) {
  const sections = (data.room_list || []).filter(s=>s.list?.length);
  const select = el('select');
  select.ariaLabel = '直播分区';
  select.add(new Option('全部推荐',''));
  sections.forEach((s,i)=>select.add(new Option(s.module_info?.title || '分区 '+(i+1),i)));
  const more = el('div','actions');
  if (sections.length) tabs.append(select,more);
  select.onchange = () => {
    more.replaceChildren();
    const section = sections[select.value];
    if (section) {
      const folder = sectionParent(section);
      if (folder) more.append(anchor('更多分区直播',link('live',{order:'area',folder}),'pill'));
    }
    listCards(section ? section.list : indexRows(data),grid);
  };
  select.onchange();
}
export async function directory(main,r,signal,retry) {
  const head = el('div','heading');
  const form = el('form','actions room-entry');
  const input = el('input','field');
  const keyword = (r.keyword || '').trim().slice(0,100);
  input.placeholder = input.ariaLabel = '搜直播、房间号或直播链接';
  input.type = 'search';
  input.maxLength = 300;
  input.value = keyword;
  input.required = true;
  const go = el('button','pill accent','搜索直播');
  input.oninput = () => { go.textContent = liveRoom(input.value) ? '进入直播间' : '搜索直播'; };
  form.append(input,go);
  form.onsubmit = event => {
    event.preventDefault();
    const term = input.value.trim();
    const id = liveRoom(term);
    if (id) navigate(roomLink(id));
    else if (!term || term.length > 100 || /^https?:\/\//i.test(term)) toast('请输入关键词、房间号或 live.bilibili.com 直播链接');
    else navigate(link('live',{keyword:term}));
  };
  head.append(el('h1','',keyword ? '“'+keyword+'” 的直播' : '直播'),form);
  const tabs = el('div','sources actions');
  for (const [key,title] of [['','推荐与分区'],['following','我的关注'],['saved','常看房间'],['history','直播记录']]) {
    const tab = anchor(title,key ? link('live',{order:key}) : '#live','pill');
    if (!keyword && (r.order === key || (!key && r.order === 'area'))) tab.ariaCurrent = 'page';
    tabs.append(tab);
  }
  const grid = el('section','grid live-grid','正在读取直播…');
  main.append(head,tabs,grid);
  if (!keyword && ['saved','history'].includes(r.order)) return localRooms(tabs,grid,r.order === 'history');
  tabs.append(button('刷新',retry,'pill'));
  const page = Math.min(1000,r.page || 1);
  if (keyword) tabs.append(anchor('原版搜索 ↗','https://search.bilibili.com/live?'+new URLSearchParams({keyword}),'pill'));
  try {
    if (keyword) {
      const data = await request('/x/web-interface/search/type',{search_type:'live_room',keyword,page},signal);
      signal.throwIfAborted();
      const rows = data.result || [];
      listCards(rows,grid,'没有找到匹配的直播间',true);
      return pager(grid,page,hasMore(data,page,rows),{keyword});
    }
    if (r.order === 'following') {
      const data = await api('following',signal,null,{page});
      const rows = data.rooms || data.list || [];
      const filter = el('select');
      filter.ariaLabel = '关注的直播状态';
      filter.add(new Option('全部关注',''));
      filter.add(new Option('本页直播中','live'));
      filter.onchange = () => listCards(filter.value ? rows.filter(v=>Number(v.live_status ?? v.liveStatus) === 1) : rows,grid,
        filter.value ? '本页暂无开播的关注' : '还没有关注的直播间',true);
      tabs.append(filter);
      filter.onchange();
      return pager(grid,page,hasMore(data,page,rows),{order:'following'});
    }
    if (r.order === 'area' && /^[1-9]\d{0,4}$/.test(r.folder)) {
      tabs.append(anchor('原版分区 ↗','https://live.bilibili.com/p/eden/area-tags?parentAreaId='+r.folder+'&areaId=0','pill'));
      const data = await api('area',signal,null,{area:r.folder,page});
      const rows = data.list || [];
      head.firstChild.textContent = data.parent_area_name || rows[0]?.area_v2_parent_name || '分区直播';
      listCards(rows,grid,'分区暂无直播',true);
      return pager(grid,page,hasMore(data,page,rows),{order:'area',folder:r.folder});
    }
    recommendations(await api('index',signal),tabs,grid);
  } catch (e) {
    if (signal.aborted) return;
    grid.replaceChildren(el('p','notice',e.message));
    // Never retry a restricted search. Offer a separate, explicitly local
    // filter over the same public cards shown in the lobby.
    if (keyword) {
      const local = button('仅在大厅推荐中找',async()=>{
        local.disabled = true;
        try {
          const data = await api('index',signal);
          const term = keyword.toLowerCase();
          const matches = rooms(indexRows(data)).filter(row=>[row.title,row.uname,row.area_name].some(v=>v.toLowerCase().includes(term)));
          local.replaceWith(el('small','','仅筛选大厅推荐，非全站搜索'));
          listCards(matches,grid,'当前推荐中没有匹配的房间');
        } catch (error) {
          if (!signal.aborted) grid.replaceChildren(el('p','notice',error.message));
          local.disabled = false;
        }
      },'pill');
      tabs.append(local);
    }
  }
}
