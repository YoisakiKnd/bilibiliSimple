import {browse, channels, filterVideos, link} from './catalog.js';
import {anchor, button, card, el, icon} from './ui.js';
import {navigate, setLink} from './navigation.js';
import {pages} from './features.js';

function choice(label, options, value, change) {
  const select = el('select');
  select.ariaLabel = label;
  for (const [key,title] of options) select.add(new Option(title,key));
  select.value = value;
  if (select.selectedIndex < 0) select.selectedIndex = 0;
  select.onchange = () => change(select.value);
  return select;
}
function tab(row, title, href, current) {
  const a = anchor(title,href,'pill');
  if (current) a.ariaCurrent = 'page';
  row.append(a);
}
function header(main, r, opts, paging) {
  const heading = el('div','heading browse-heading');
  const actions = el('div','actions');
  const tabs = el('div','sources actions');
  const h1 = el('h1','',pages[r.name]);
  const sort = options => choice('排序', options, r.order, order => navigate(paging(r,1,{order})));
  let refresh;
  if (r.name === 'home') {
    tabs.classList.add('channels');
    tabs.ariaLabel = '视频分区';
    tab(tabs,'综合推荐','#home',!r.rid);
    for (const [rid,name] of channels) tab(tabs,name,link('home',{rid}),r.rid === rid);
    if (r.rid) {
      h1.textContent = (channels.find(([id])=>r.rid === id)?.[1] || r.rid) + ' · 分区榜单精选';
      actions.append(el('span','rank-hint','本榜内排序'),sort([['','最新发布'],['click','最多播放'],['dm','最多弹幕']]));
      if (opts.modules.hot !== false) actions.append(anchor('查看排名',link('hot',{order:'rank',rid:r.rid}),'pill'));
    } else {
      refresh = anchor('换一批',paging(r,r.page+1),'pill refresh-feed');
      refresh.prepend(icon('refresh'));
      actions.append(refresh);
    }
  } else if (r.name === 'hot') {
    for (const [order,title] of [['','综合热门'],['rank','排行榜'],['weekly','每周必看'],['classic','入站必刷']]) {
      tab(tabs,title,order ? link('hot',{order}) : '#hot',r.order === order);
    }
    if (r.order === 'rank') {
      const options = [['','全站榜'],['origin','原创榜'],['rookie','新人榜'],...channels];
      actions.append(choice('榜单分类',options,r.rankType || r.rid,key => {
        const params = {order:'rank'};
        if (key === 'origin' || key === 'rookie') params.type = key;
        else if (key) params.rid = key;
        navigate(link('hot',params));
      }));
    }
  } else {
    const keyword = r.keyword;
    h1.textContent = '“' + keyword + '” 的' + (r.users ? '用户' : '视频');
    tab(tabs,'视频',link('search',{keyword}),!r.users);
    tab(tabs,'用户',link('search',{keyword,type:'bili_user'}),r.users);
    if (opts.modules.live !== false) tab(tabs,'直播',link('live',{keyword}),false);
    if (!r.users) {
      actions.append(sort([['','综合排序'],['click','最多播放'],['pubdate','最新发布'],['dm','最多弹幕'],['stow','最多收藏']]),
        choice('视频时长',[['','全部时长'],['1','10 分钟以下'],['2','10–30 分钟'],['3','30–60 分钟'],['4','60 分钟以上']],
          r.duration,duration=>navigate(paging(r,1,{duration}))),
        choice('视频分区',[['','全部分区'],...channels],r.tid,tid=>navigate(paging(r,1,{tid}))));
    }
  }
  heading.append(h1,actions);
  main.append(heading,tabs);
  if (r.rid && tabs.classList.contains('channels') && tabs.scrollWidth > tabs.clientWidth) {
    tabs.querySelector('[aria-current=page]')?.scrollIntoView({inline:'center',block:'nearest'});
  }
  return {actions,refresh};
}

export async function discover(main,r,opts,signal,pager,retry,paging) {
  const {actions,refresh} = header(main,r,opts,paging);
  if (r.users) {
    const {community} = await import('./community.js');
    if (!signal.aborted) await community(main,r,opts,signal,pager,retry);
    return;
  }
  const grid = el('div','grid');
  grid.ariaLabel = pages[r.name];
  for (let i=0;i<8;i++) grid.append(el('div','thumb skeleton'));
  const note = el('p','notice');
  const footer = el('div','browse-footer');
  footer.setAttribute('aria-live','polite');
  main.append(grid,note,footer);
  const previous = history.state?.feed;
  let data;
  try { data = previous || await browse(r,signal); }
  catch (e) {
    // Keep channel and sort controls usable even if a particular API is down.
    if (signal.aborted) return;
    const panel = el('section','empty');
    panel.append(el('p','',e.message),button('重试',retry,'pill'),anchor('前往原版 ↗',document.querySelector('#original').href,'pill'));
    grid.replaceWith(panel);
    return;
  }
  if (signal.aborted) return;
  if (data.series) {
    const options = data.series.map(({name,number})=>[number,name || '第 '+number+' 期']);
    actions.append(choice('每周必看期数',options,data.number,folder=>navigate(link('hot',{order:'weekly',folder}))));
  }
  function cache() {
    // Keep only lightweight metadata, not a second DOM tree or playback data.
    history.replaceState({...history.state,feed:data},'');
  }
  function draw(items) {
    const visible = filterVideos(items,opts.blocked);
    grid.append(...visible.map(v=>{
      const node = card(v,opts);
      if (r.name === 'hot' && r.order === 'rank') node.append(el('span','rank',v.rank));
      return node;
    }));
    const hidden = data.items.length - grid.childElementCount;
    const empty = r.rid || r.order === 'rank' ? '本页暂无上榜视频。' : '这一页没有找到视频。';
    note.textContent = hidden ? '已过滤 ' + hidden + ' 条内容' : !data.items.length ? empty : '';
    note.className = grid.childElementCount ? 'notice' : 'empty';
  }
  function redraw() {
    grid.replaceChildren();
    draw(data.items);
  }
  window.addEventListener('browse-filter',redraw,{signal});
  redraw();
  if (!previous) cache();

  // Continuous mode only appends two pages to this history entry. Finite
  // curated lists always use explicit paging and never prefetch a new list.
  let end = data.endPage || r.page;
  let observer, pending;
  const auto = el('input');
  auto.type = 'checkbox';
  auto.name = 'continuousFeed';
  if (!r.rid && (r.name !== 'hot' || !r.order)) {
    const label = el('label','continuous');
    label.title = '滚动到底部时最多再加载两页，之后手动翻页';
    auto.checked = localStorage.continuousFeed === 'on';
    auto.onchange = () => {
      if (auto.checked) localStorage.continuousFeed = 'on';
      else delete localStorage.continuousFeed;
      pending?.abort();
      pending = null;
      controls();
    };
    label.append(auto,'连续加载');
    actions.prepend(label);
  }
  function controls(error) {
    observer?.disconnect();
    footer.replaceChildren();
    if (refresh) setLink(refresh,paging(r,end+1));
    if (error) footer.append(el('p','notice',error+'，可手动翻页重试。'));
    else if (auto.checked && end === r.page+2 && data.more) footer.append(el('p','notice','已连续加载 3 页，请手动翻页继续。'));
    if (!data.more && r.page === 1) return;
    const bar = pager(r,data);
    footer.append(bar);
    if (error || !auto.checked || !data.more || end >= r.page+2) return;
    observer = new IntersectionObserver(([entry])=>{
      if (!entry.isIntersecting || !bar.isConnected || pending || signal.aborted) return;
      if (document.hidden) {
        observer.disconnect();
        document.addEventListener('visibilitychange',()=>{ if (bar.isConnected) controls(); },{once:true,signal});
      } else appendPage();
    });
    observer.observe(bar);
  }
  async function appendPage() {
    observer.disconnect();
    footer.replaceChildren(el('p','notice','正在加载下一页…'));
    pending = new AbortController();
    const request = AbortSignal.any([signal,pending.signal]);
    try {
      const more = await browse({...r,page:end+1},request);
      if (request.aborted) return;
      const ids = new Set(data.items.map(v=>v.id));
      const items = more.items.filter(v=>!ids.has(v.id) && ids.add(v.id));
      data = {items:data.items.concat(items),more:more.more,endPage:++end};
      draw(items);
      cache();
      controls();
    } catch (e) {
      if (!request.aborted) controls(e.message);
    } finally {
      if (!request.aborted) pending = null;
    }
  }
  signal.addEventListener('abort',()=>observer?.disconnect(),{once:true});
  controls();
}
