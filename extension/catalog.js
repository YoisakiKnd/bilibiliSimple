import { request, parseInput } from './bili.js';

import {pages} from './features.js';
export const validId = id => /^(BV[\da-zA-Z]{10}|av\d+)$/i.test(id);
const positive = n => Number.isSafeInteger(+n) && +n > 0 ? +n : 1;
export function link(name, params = {}) {
  const query = new URLSearchParams(params).toString();
  return '#' + name + (query ? '?' + query : '');
}
export function route(hash) {
  const raw = hash.replace(/^#/, '');
  const url = new URL(raw.startsWith('https://') ? raw : 'https://local/' + raw);
  const q = url.searchParams;
  let name = url.pathname.slice(1);
  if (url.hostname === 'www.bilibili.com' && name.startsWith('video/')) {
    const {id, p, t} = parseInput(url.href);
    return {name:'watch', id, p:positive(p), t:Math.max(0, t)};
  }
  if (url.hostname === 'search.bilibili.com') name = 'search';
  if (!Object.hasOwn(pages, name)) name = 'home';
  if (name === 'watch' && !validId(q.get('id'))) throw new Error('视频编号无效');
  const cloud = name === 'recent' && q.get('order') === 'cloud';
  return {name, id:q.get('id'), p:positive(q.get('p')), t:Math.max(0, Number(q.get('t')) || 0),
    page:cloud && !q.has('offset') ? 1 : positive(q.get('page')), keyword:q.get('keyword') || '', order:q.get('order') || '',
    fromCloud:name === 'watch' && q.get('resume') === 'cloud',
    folder:q.get('folder') || '', offset:q.get('offset') || '',
    list:name === 'watch' && ['newest','oldest'].includes(q.get('list')) ? q.get('list') : ''};
}
// Only public Bilibili parameters belong in a copied URL. Local queue state
// lives in the tab's history, not in the query string.
export function publicUrl(r, audio = false) {
  const url = new URL('https://www.bilibili.com/');
  if (r.name === 'watch') {
    if (!validId(r.id)) throw new Error('视频编号无效');
    url.pathname = '/video/' + r.id + '/';
    if (r.p > 1) url.searchParams.set('p', positive(r.p));
    if (!audio && Number.isFinite(r.t) && r.t >= 1) url.searchParams.set('t',Math.floor(r.t));
    if (audio) url.hash = 'listen';
  } else if (r.name === 'search') {
    url.hostname = 'search.bilibili.com';
    url.pathname = '/all';
    url.searchParams.set('keyword',r.keyword || '');
    if (r.page > 1) url.searchParams.set('page',r.page);
    if (r.order) url.searchParams.set('order',r.order);
  } else if (r.name !== 'home' || r.page > 1) {
    const extra = {};
    // Leave the account's history cursor out of the shareable address.
    if (r.name === 'recent' && r.order === 'cloud') {
      url.hash = link('recent',{order:'cloud',...(r.page > 1 ? {page:r.page} : {})});
      return url.href;
    }
    if (r.page > 1) extra.page = r.page;
    for (const key of ['folder','offset','order']) if (r[key]) extra[key] = r[key];
    url.hash = link(r.name,extra);
  }
  return url.href;
}
export function original(r) {
  const url = new URL({
    hot:'https://www.bilibili.com/v/popular/all/', following:'https://t.bilibili.com/',
    search:'https://search.bilibili.com/all', later:'https://www.bilibili.com/watchlater/',
    recent:'https://www.bilibili.com/account/history',
    watch:'https://www.bilibili.com/video/' + r.id + '/'
  }[r.name] || 'https://www.bilibili.com/');
  if (r.name === 'watch') {
    url.searchParams.set('p', r.p);
    if (r.t) url.searchParams.set('t', Math.floor(r.t));
  }
  if (r.name === 'search') {
    url.searchParams.set('keyword', r.keyword);
    url.searchParams.set('page', r.page);
  }
  url.searchParams.set('bs_original', '1');
  return url.href;
}
export function cover(value, width = 480) {
  if (!value) return '';
  try {
    const u = new URL(value, 'https://www.bilibili.com');
    if (!/^https?:$/.test(u.protocol) || !u.hostname.endsWith('.hdslb.com')) return '';
    return 'https://' + u.hostname + u.pathname.split('@')[0] + '@' + width + 'w_' + Math.round(width*9/16) + 'h_1c.webp';
  } catch { return ''; }
}
export function normalize(v) {
  const seconds = typeof v.duration === 'string' ? v.duration.split(':').reduce((s,n) => s*60 + Number(n), 0) : v.duration;
  return {
    id: v.bvid || v.bv_id, title: (v.title || '').replace(/<\/?em\b[^>]*>/gi, '').replaceAll('&amp;', '&'),
    author: v.owner?.name || v.upper?.name || v.author || '', pic:v.pic || v.cover,
    duration: seconds, views:v.stat?.view ?? v.cnt_info?.play ?? v.play, date:v.pubdate
  };
}
export function playable(items) {
  return items.filter(v => v && (!v.goto || v.goto === 'av') && !v.is_ad && !v.ad_info)
    .map(normalize).filter(v => validId(v.id));
}
export function filterVideos(items, keywords) {
  if (!keywords.length) return items;
  return items.filter(v => {
    const text = (v.title + ' ' + v.author).toLowerCase();
    return !keywords.some(word => text.includes(word.toLowerCase()));
  });
}
export async function browse(r, signal) {
  const {page, keyword, order, name} = r;
  if (name === 'home') {
    const data = await request('/x/web-interface/index/top/feed/rcmd', {
      feed_version:'V8', fresh_idx:page, fresh_type:page === 1 ? 3 : 4, ps:16, version:1
    }, signal);
    return {items:playable(data.item || []), more:true};
  }
  if (name === 'hot') {
    const data = await request('/x/web-interface/popular', {pn:page, ps:16}, signal);
    return {items:playable(data.list || []), more:!data.no_more};
  }
  if (name === 'search') {
    const data = await request('/x/web-interface/search/type', {search_type:'video', keyword, page, order}, signal);
    return {items:playable(data.result || []), more:page < data.numPages};
  }
  const {library} = await import('./library.js');
  return library(r, signal);
}
