import {syncAddress} from './navigation.js';
import {pages} from './features.js';
import {link, route} from './catalog.js';
import {$, el, anchor, button} from './ui.js';
import {opts, navigation} from './shell.js';

const main = $('main');
let controller, lists;
function paging(r, page, values = {}) {
  const params = {page};
  if (r.keyword) params.keyword = r.keyword;
  if (r.order) params.order = r.order;
  if (r.folder) params.folder = r.folder;
  if (r.mid) params.mid = r.mid;
  if (r.rid) params.rid = r.rid;
  if (r.tid) params.tid = r.tid;
  if (r.rankType) params.type = r.rankType;
  if (r.users) params.type = 'bili_user';
  else if (r.duration) params.duration = r.duration;
  return link(r.name, {...params, ...values});
}
function pager(r, data) {
  const bar = el('div','pager');
  const cursor = r.name === 'following' || (r.name === 'space' && !['uploads','collections'].includes(r.order)) || (r.name === 'recent' && r.order === 'cloud');
  if (r.page > 1) bar.append(cursor ? button('上一页', () => history.back(),'pill') : anchor('上一页', paging(r, r.page-1),'pill'));
  const end = data.endPage || r.page;
  bar.append(el('span', '', '第 ' + r.page + (end > r.page ? '–'+end : '') + ' 页'));
  if (data.more) bar.append(anchor('下一页', paging(r, end+1, data.offset ? {offset:data.offset} : {}), 'pill next'));
  return bar;
}
async function feed(r, signal) {
  if (['home','hot','search'].includes(r.name)) {
    const {discover} = await import('./browse.js');
    if (!signal.aborted) await discover(main,r,opts,signal,pager,render,paging);
    return;
  }
  // The library owns its own loading, retry and empty states. Never fall
  // through to a second account request when it has already handled a page.
  lists ||= await import('./library.js');
  if (!signal.aborted) await lists.libraryFeed(main,r,opts,signal,pager,render,paging);
}
async function render() {
  controller?.abort();
  controller = new AbortController();
  const {signal} = controller;
  window.scrollTo(0,0);
  main.replaceChildren();
  try {
    let r = route(location.hash);
    if (location.hash.startsWith('#https:')) {
      // Keep only navigation parameters, not tracking data from the original URL.
      const timed = new URL(location.hash.slice(1)).searchParams.has('t');
      const url = r.name === 'watch' ? link('watch', {id:r.id,p:r.p,...(timed ? {t:r.t} : {})}) : paging(r,r.page);
      history.replaceState(null,'',url);
      r = route(url);
    }
    syncAddress(location.hash || '#home');
    document.title = pages[r.name] + ' · 轻站';
    navigation(r);
    if (opts.modules[r.name] === false) {
      main.append(anchor('此模块已关闭，前往设置开启 →','#settings','pill'));
    } else if (r.name === 'settings') {
      const {settings} = await import('./settings.js');
      if (!signal.aborted) await settings(main, opts, () => navigation(r));
    } else if (r.name === 'live') {
      const {live} = await import('./live.js');
      if (!signal.aborted) await live(main,r,signal,render);
    } else if (r.name === 'watch') {
      const {watch} = await import('./watch.js');
      if (!signal.aborted) await watch(main, r, opts, signal);
    } else await feed(r, signal);
    if (!signal.aborted && history.state?.scrollY) window.scrollTo(0,history.state.scrollY);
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
