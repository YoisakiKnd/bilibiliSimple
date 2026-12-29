import {navigate, syncAddress} from './navigation.js';
import {pages} from './features.js';
import {link, route, browse, filterVideos} from './catalog.js';
import {$, el, icon, anchor, button, card, listen, time} from './ui.js';
import {opts, navigation} from './shell.js';

const main = $('main');
let controller;
function paging(r, page, values = {}) {
  const params = {page};
  if (r.keyword) params.keyword = r.keyword;
  if (r.order) params.order = r.order;
  if (r.folder) params.folder = r.folder;
  return link(r.name, {...params, ...values});
}
function pager(r, data) {
  const bar = el('div','pager');
  const cursor = r.name === 'following' || (r.name === 'recent' && r.order === 'cloud');
  if (r.page > 1) bar.append(cursor ? button('上一页', () => history.back(),'pill') : anchor('上一页', paging(r, r.page-1),'pill'));
  bar.append(el('span', '', '第 ' + r.page + ' 页'));
  if (data.more) bar.append(anchor('下一页', paging(r, r.page+1, data.offset ? {offset:data.offset} : {}), 'pill next'));
  return bar;
}
async function feed(r, signal) {
  const heading = el('div','heading');
  const h1 = el('h1','', r.name === 'search' ? '“' + r.keyword + '” 的视频' : pages[r.name]);
  heading.append(h1);
  if (r.name === 'home') {
    const refresh = anchor('换一批', paging(r, r.page+1), 'pill');
    refresh.prepend(icon('refresh'));
    heading.append(refresh);
  }
  if (r.name === 'search') {
    const sort = el('select');
    sort.ariaLabel = '排序';
    for (const [key,label] of [['','综合排序'],['click','最多播放'],['pubdate','最新发布'],['stow','最多收藏']]) sort.add(new Option(label, key));
    sort.value = r.order;
    sort.onchange = () => navigate(paging(r, 1, {order:sort.value}));
    heading.append(sort);
  }
  const cloud = r.name === 'recent' && r.order === 'cloud';
  const audio = r.name === 'recent' && r.order === 'audio';
  if (audio && opts.modules.listen === false) return navigate('#recent',true);
  if (r.name === 'recent' && !cloud) {
    const actions = el('div','actions');
    const clear = button('清空记录', () => {
      const cancel = button('取消', () => actions.replaceChildren(clear),'pill');
      const remove = button(audio ? '确认清空只听记录' : '确认清空本机视频记录', () => {
        localStorage.removeItem(audio ? 'historyList' : 'recent');
        if (r.page > 1) navigate(audio ? '#recent?order=audio' : '#recent',true);
        else render();
      },'pill clear-recent');
      actions.replaceChildren(cancel,remove);
      cancel.focus();
    },'pill');
    actions.append(clear);
    heading.append(actions);
  }
  main.replaceChildren(heading);
  if (r.name === 'recent') {
    const sources = el('div','sources actions');
    for (const [key,title] of [['','本机视频'],['audio','只听记录'],['cloud','B 站云端']]) {
      if (key === 'audio' && opts.modules.listen === false) continue;
      const tab = anchor(title,key ? link('recent',{order:key}) : '#recent','pill');
      if (key === r.order) tab.ariaCurrent = 'page';
      sources.append(tab);
    }
    if (cloud) sources.append(el('small','','读取 B 站播放进度，不上传本机记录'));
    main.append(sources);
  }
  const grid = el('div', 'grid');
  grid.ariaLabel = pages[r.name];
  for (let i=0;i<8;i++) grid.append(el('div', 'thumb skeleton'));
  main.append(grid);
  // Keep only this entry's lightweight card metadata, not a second DOM tree.
  const cacheable = ['home','hot','search'].includes(r.name);
  const previous = cacheable && history.state?.feed;
  const data = previous || await browse(r, signal).catch(error => {
    if (!cloud) throw error;
    if (signal.aborted) return;
    const panel = el('section','empty');
    const login = anchor('登录 B 站','https://passport.bilibili.com/login','pill');
    login.target = '_blank';
    login.rel = 'noopener';
    panel.append(el('p','',error.message),login,button('重试',render,'pill'));
    grid.replaceWith(panel);
  });
  if (signal.aborted || !data) return;
  if (cacheable && !previous) history.replaceState({feed:data},'');
  if (data.native) $('#original').href = data.native;
  if (r.name === 'queue' && data.first) {
    const actions = el('div','actions');
    const order = el('select');
    order.ariaLabel = '清单顺序';
    order.add(new Option('最新加入在前','newest'));
    order.add(new Option('最早加入在前','oldest'));
    order.value = data.order;
    order.onchange = () => navigate(link('queue',{order:order.value}));
    actions.append(order);
    const start = {id:data.first.id, p:data.first.p || 1, list:data.order};
    if (opts.modules.listen !== false) actions.append(button('只听连播',() => listen(start),'pill listen-all'));
    if (opts.takeover.watch !== false) actions.append(anchor('顺序播放',link('watch',start),'pill accent play-all'));
    heading.classList.add('queue-heading');
    heading.append(actions);
  }
  if (data.folders) {
    const select = el('select');
    select.ariaLabel = '收藏夹';
    for (const f of data.folders) select.add(new Option(f.title, f.id));
    select.value = data.folder;
    select.onchange = () => navigate(link('fav',{folder:select.value}));
    heading.append(select);
  }
  const items = cacheable || r.name === 'following' ? filterVideos(data.items, opts.blocked) : data.items;
  if (audio) {
    grid.className = 'audio-history';
    grid.replaceChildren(...items.map(v => {
      const row = button('',() => listen(v),'audio-entry');
      row.append(icon('listen'),el('strong','',v.title),el('span','','P' + v.p + ' · ' + time(v.t)),el('span','',v.t ? '继续听' : '重新听'));
      return row;
    }));
  } else grid.replaceChildren(...items.map(v => card(v, opts, r.name === 'queue' ? render : null)));
  if (items.length !== data.items.length) main.append(el('p','notice','本页已过滤 ' + (data.items.length - items.length) + ' 条内容'));
  if (!items.length) {
    const recent = cloud ? '这一页没有可播放的普通投稿。' : audio ? '还没有只听记录。' : '你在轻站看过的视频会出现在这里。';
    const hint = {queue:'点击视频封面上的书签，把想看的视频留在这台设备。',recent};
    main.append(el('p','empty',hint[r.name] || '这一页没有找到视频。'));
  }
  if (data.more || r.page > 1) main.append(pager(r, data));
  if (previous && history.state?.scrollY) window.scrollTo(0,history.state.scrollY);
}
async function render() {
  controller?.abort();
  controller = new AbortController();
  const {signal} = controller;
  window.scrollTo(0,0);
  main.replaceChildren();
  try {
    const r = route(location.hash);
    if (location.hash.startsWith('#https:')) {
      // Keep only navigation parameters, not tracking data from the original URL.
      const url = r.name === 'watch' ? link('watch', {id:r.id,p:r.p,t:r.t}) : paging(r,r.page);
      history.replaceState(null,'',url);
    }
    syncAddress(location.hash || '#home');
    document.title = pages[r.name] + ' · 轻站';
    navigation(r);
    if (opts.modules[r.name] === false) {
      main.append(anchor('此模块已关闭，前往设置开启 →','#settings','pill'));
    } else if (r.name === 'settings') {
      const {settings} = await import('./settings.js');
      if (!signal.aborted) settings(main, opts, () => navigation(r));
    } else if (r.name === 'watch') {
      const {watch} = await import('./watch.js');
      if (!signal.aborted) await watch(main, r, opts, signal);
    } else await feed(r, signal);
  } catch (error) {
    if (signal.aborted) return;
    const panel = el('section', 'empty');
    panel.append(el('h2','','暂时无法加载'),el('p','',error.message),button('重试',render,'pill'),anchor('前往原版 ↗',$('#original').href,'pill'));
    main.replaceChildren(panel);
  }
}
window.addEventListener('hashchange',render);
window.addEventListener('pageshow',e => { if (e.persisted) render(); });
render();
