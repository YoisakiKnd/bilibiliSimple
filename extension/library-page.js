import {cover,link} from './catalog.js';
import {pages} from './features.js';
import {navigate} from './navigation.js';
import {el,icon,anchor,button,card,listen,time,toast} from './ui.js';
import {library,historyKey,localPage} from './library.js';
import {sources,choice,searchBox} from './library-controls.js';
import {queueControls,queueOrder,playback,saveToList,check,arrange,removeSelected} from './library-manage.js';

function historySources(main,heading,r,opts,refresh) {
  const labels = [['','本机视频'],['audio','只听记录'],['live','直播记录'],['cloud','B 站云端']];
  const tabs = sources(labels.filter(([key]) => key === 'audio' ? opts.modules.listen !== false : key !== 'live' || opts.modules.live !== false)
    .map(([key,title]) => [key,title,key ? link('recent',{order:key}) : '#recent']),r.order);
  main.append(tabs);
  if (r.order === 'cloud') {
    tabs.append(el('small','','只读 B 站播放进度，不上传本机记录'));
    return;
  }
  if (localStorage.privateMode === 'on') tabs.append(el('small','','无痕播放中，不新增本机记录'));
  const actions = el('div','actions');
  const clear = button('清空记录',() => {
    const cancel = button('取消',() => actions.replaceChildren(clear),'pill');
    const title = labels.find(([key]) => key === r.order)?.[1] || '本机视频';
    const remove = button('确认清空' + title,() => {
      localStorage.removeItem(historyKey(r.order));
      if (r.page > 1) navigate(link('recent',r.order ? {order:r.order} : {}),true);
      else refresh();
    },'pill clear-recent');
    actions.replaceChildren(cancel,remove);
    cancel.focus();
  },'pill');
  actions.append(clear);
  heading.append(actions);
}
function historyDay(at) {
  const date = new Date(at);
  if (!at || !Number.isFinite(date.getTime())) return '更早的记录';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return '今天';
  now.setDate(now.getDate()-1);
  if (date.toDateString() === now.toDateString()) return '昨天';
  return date.toLocaleDateString('zh-CN');
}
function historyRemove(v,order,refresh) {
  const remove = button('移除',() => {
    const key = historyKey(order);
    const rows = JSON.parse(localStorage[key] || '[]');
    const id = order === 'live' ? 'roomid' : 'id';
    localStorage[key] = JSON.stringify(rows.filter(row => row[id] !== v[id] || row.at !== v.at));
    refresh();
  },'history-remove');
  remove.ariaLabel = '移除记录：' + v.title;
  return remove;
}
function audioRow(v) {
  const row = el('div','history-audio-row');
  const play = button('',() => listen(v),'audio-entry');
  play.append(icon('listen'),el('strong','',v.title),el('span','','P' + v.p + ' · ' + time(v.t)),el('span','',v.t ? '继续听' : '重新听'));
  row.append(play);
  return row;
}
function roomCard(v) {
  const node = el('article','card');
  const a = anchor('',link('live',{room:v.roomid}));
  const thumb = el('div','thumb');
  const src = cover(v.cover);
  if (src) {
    const image = el('img');
    image.loading = 'lazy';
    image.alt = '';
    image.src = src;
    thumb.append(image);
  }
  thumb.append(el('span','duration',v.area_name || '直播间'));
  a.append(thumb,el('h3','',v.title),el('div','meta',v.uname || '房间 ' + v.roomid));
  node.append(a);
  return node;
}
function favoriteControls(heading,tools,r,data) {
  if (!data.folders) return;
  const go = (keyword,order) => navigate(link('fav',{folder:data.folder,...(keyword ? {keyword} : {}),...(order ? {order} : {})}));
  heading.append(choice('收藏夹',data.folders.map(f => [f.id,f.title]),data.folder,folder => navigate(link('fav',{folder}))));
  tools.append(searchBox('搜索此收藏夹',r.keyword,value => go(value,r.order)),
    choice('收藏排序',[['','最近收藏'],['view','播放最多'],['pubtime','最新发布']],r.order,value => go(r.keyword,value)));
}
function matches(v,keyword,filter,period) {
  if (keyword && ![v.title,v.author,v.uname,v.id,v.roomid].join(' ').toLowerCase().includes(keyword)) return false;
  if (period) {
    const since = new Date();
    since.setHours(0,0,0,0);
    since.setDate(since.getDate()-Number(period)+1);
    if (!v.at || v.at < since) return false;
  }
  switch (filter) {
    case 'continue': return v.t > 0 && !v.complete;
    case 'unwatched': return !v.t && !v.complete;
    case 'finished': return v.complete;
    case 'short': return v.duration > 0 && v.duration < 600;
    case 'long': return v.duration >= 600;
    default: return true;
  }
}
function showList(main,heading,r,opts,signal,pager,render,data,later) {
  const recent = r.name === 'recent';
  const queue = r.name === 'queue';
  const live = recent && r.order === 'live';
  const audio = recent && r.order === 'audio';
  const cloud = recent && r.order === 'cloud';
  const tools = el('div','actions library-tools');
  const controls = el('div','actions library-tools library-manage');
  const content = el('section');
  const selected = new Set();
  let editing = false;
  let page = r.page;
  const refresh = () => {
    if (signal.aborted) return;
    if (queue || (recent && !cloud)) {
      library(r,signal).then(result => {
        if (signal.aborted) return;
        if (r.page > 1 && !result.items.length) navigate(link(r.name,{page:r.page-1,order:r.order,folder:r.folder}),true);
        else { data = result; update(); }
      }).catch(e => toast(e.message));
    } else render();
  };
  const playbackBar = el('div','actions');
  if (queue) {
    heading.classList.add('queue-heading');
    if (data.all.length) playbackBar.append(queueOrder(r,data));
    heading.append(playbackBar);
    queueControls(main,r,render);
    window.addEventListener('library-lists',render,{signal});
  }
  if (r.name === 'fav') favoriteControls(heading,tools,r,data);
  const input = el('input','field library-filter');
  input.type = 'search';
  input.placeholder = input.ariaLabel = (data.all ? '' : '本页') + (live ? '搜索直播间或主播' : '筛选标题或 UP 主');
  const filters = [['','全部视频']];
  if (recent || r.name === 'later') filters.push(['continue','可续播']);
  if (cloud || r.name === 'later') filters.push(['finished','已看完']);
  if (r.name === 'later') filters.push(['unwatched','未观看']);
  filters.push(['short','10 分钟以下'],['long','10 分钟及以上']);
  const filter = choice('筛选视频',filters,'',reset);
  const period = choice('记录日期',[['','全部日期'],['1','今天'],['7','近 7 天'],['30','近 30 天']],'',reset);
  input.oninput = reset;
  if (r.name !== 'fav') tools.append(input);
  if (recent) tools.append(period);
  if (!live) tools.append(filter);
  const counter = el('small');
  counter.role = 'status';
  tools.append(counter);
  if (!recent) {
    if (!queue) tools.append(playbackBar);
    const edit = button('批量管理',() => {
      editing = !editing;
      edit.textContent = editing ? '完成' : '批量管理';
      edit.ariaPressed = String(editing);
      selected.clear();
      update();
    },'pill library-batch');
    tools.append(edit);
  }
  main.append(tools,controls,content);
  function reset() {
    selected.clear();
    page = data.all ? 1 : r.page;
    update();
  }
  function update() {
    const keyword = input.value.trim().toLowerCase();
    const filtered = !!(keyword || filter.value || period.value);
    const localPaging = data.all && (filtered || editing);
    if (!localPaging) page = r.page;
    const matching = (data.all || data.items).filter(v => matches(v,keyword,filter.value,period.value));
    if (localPaging) page = Math.min(page,Math.ceil(matching.length/16) || 1);
    const visible = data.all ? localPage(matching,page) : {...data,items:matching};
    counter.textContent = (data.all ? '' : '本页 ') + matching.length + ' 条';
    const grid = el('div',audio ? 'audio-history' : 'grid');
    grid.ariaLabel = pages[r.name];
    function selection() {
      controls.hidden = !editing;
      if (recent) return;
      playbackBar.querySelector('.library-play')?.remove();
      if (!editing) {
        const list = queue && !filtered ? data.order + (r.folder ? ':' + r.folder : '') : '';
        playbackBar.append(playback(matching,opts,list));
        controls.replaceChildren();
        return;
      }
      const active = matching.filter(v => selected.has(v.id));
      controls.replaceChildren(check('全选本页',visible.items.length && visible.items.every(v => selected.has(v.id)),on => {
        for (const v of visible.items) on ? selected.add(v.id) : selected.delete(v.id);
        update();
      }),el('small','','已选 ' + active.length + ' 条'));
      if (!active.length) return;
      if (opts.modules.queue !== false) controls.append(button('存入清单',() => saveToList(active),'pill save-selection'));
      if (queue) controls.append(button('移除所选',() => removeSelected(r,active,() => {selected.clear(); refresh();}),'pill library-alert'));
      controls.append(playback(active,opts));
    }
    selection();
    let day;
    for (const v of visible.items) {
      if (recent && day !== historyDay(v.at)) {
        day = historyDay(v.at);
        grid.append(el('h2','history-day',day));
      }
      const node = audio ? audioRow(v) : live ? roomCard(v) : card(v,opts,queue && !r.folder ? refresh : null);
      // The regular bookmark toggles the default queue. Inside a named list,
      // removal must affect this list only, never the original bookmark.
      if (queue && r.folder) {
        const save = node.querySelector('.save');
        if (save) {
          save.ariaLabel = save.title = '从此清单移除';
          save.ariaPressed = 'true';
          save.replaceChildren(icon('queue'));
          save.onclick = () => removeSelected(r,[v],refresh);
        }
      }
      if (later && v.aid) node.append(later.laterButton(v.aid,signal,render));
      const bar = el('div','actions library-edit');
      if (recent && !audio && v.at) bar.append(el('small','library-subtle',new Date(v.at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})));
      if (recent && !cloud) bar.append(historyRemove(v,r.order,refresh));
      if (editing) {
        bar.append(check('选择',selected.has(v.id),on => { on ? selected.add(v.id) : selected.delete(v.id); selection(); }));
        if (queue && !filtered) arrange(bar,r,data,v,refresh);
      }
      if (bar.childElementCount) node.append(bar);
      grid.append(node);
    }
    content.replaceChildren(grid);
    if (!visible.items.length) {
      const empty = queue ? (r.folder ? '可从默认清单或收藏页批量存入视频。' : '点击视频封面上的书签，把想看的视频留在这台设备。') :
        cloud ? '这一页没有可播放的普通投稿。' : recent ? '暂无播放记录。' : '这一页没有找到视频。';
      content.append(el('p','empty',filtered ? '没有匹配的内容，请调整筛选条件。' : empty));
    }
    if (visible.more || page > 1) {
      if (!localPaging) content.append(pager(r,visible));
      else {
        const bar = el('div','pager');
        function turn(delta) { page += delta; update(); tools.scrollIntoView(); }
        if (page > 1) bar.append(button('上一页',() => turn(-1),'pill'));
        bar.append(el('span','','第 ' + page + ' 页'));
        if (visible.more) bar.append(button('下一页',() => turn(1),'pill next'));
        content.append(bar);
      }
    }
  }
  update();
}

// On Back the host recreates the frame. Restore scroll only after the list's
// spacing is known; otherwise Chrome may move its scroll anchor on CSS load.
function loadStyles(signal) {
  return new Promise(resolve => {
    const style = el('link');
    style.id = 'library-style';
    style.rel = 'stylesheet';
    style.href = 'library.css';
    function finish(event) {
      style.onload = style.onerror = null;
      signal.removeEventListener('abort',finish);
      if (event.type !== 'load') style.remove();
      resolve();
    }
    style.onload = style.onerror = finish;
    signal.addEventListener('abort',finish,{once:true});
    document.head.append(style);
  });
}

export async function libraryPage(main,r,opts,signal,pager,render) {
  if (!document.querySelector('#library-style')) {
    await loadStyles(signal);
    if (signal.aborted) return;
  }
  const heading = el('div','heading');
  heading.append(el('h1','',pages[r.name]));
  main.replaceChildren(heading);
  if (['space','account','following'].includes(r.name)) {
    const {community} = await import('./community.js');
    if (!signal.aborted) await community(main,r,opts,signal,pager,render);
    return;
  }
  if (r.name === 'recent') {
    if ((r.order === 'audio' && opts.modules.listen === false) || (r.order === 'live' && opts.modules.live === false)) return navigate('#recent',true);
    historySources(main,heading,r,opts,render);
  }
  const loading = el('p','notice','正在读取…');
  main.append(loading);
  try {
    const data = await library(r,signal);
    const later = r.name === 'later' && opts.modules.interact !== false ? await import('./interact.js') : null;
    if (signal.aborted) return;
    if (data.native) document.querySelector('#original').href = data.native;
    showList(main,heading,r,opts,signal,pager,render,data,later);
    loading.remove();
  } catch (e) {
    if (signal.aborted) return;
    const panel = el('section','empty');
    panel.append(el('p','',e.message),button('重试',render,'pill'));
    if (r.name === 'queue') panel.append(anchor('默认清单','#queue','pill'));
    else if (r.name !== 'recent' || r.order === 'cloud') {
      const login = anchor('登录 B 站','https://passport.bilibili.com/login','pill');
      login.target = '_blank';
      login.rel = 'noopener';
      panel.append(login,anchor('前往原版 ↗',document.querySelector('#original').href,'pill'));
    }
    loading.replaceWith(panel);
  }
}
