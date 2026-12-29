import { request, parseInput } from './bili.js';

import {pages} from './features.js';
// Public video partitions only. Bangumi and film feeds require a different
// player and are deliberately not advertised as ordinary video channels.
export const channels = [
  ['1','动画'],['4','游戏'],['3','音乐'],['36','知识'],['188','科技'],['160','生活'],
  ['211','美食'],['217','动物圈'],['234','运动'],['223','汽车'],['129','舞蹈'],
  ['119','鬼畜'],['155','时尚'],['5','娱乐'],['181','影视'],['168','国创相关']
];
const partition = value => /^[1-9]\d{0,3}$/.test(value) ? value : '';
export const validId = id => /^(BV[\da-zA-Z]{10}|av\d+)$/i.test(id);
export function liveRoom(input) {
  const room = String(input || '').trim().match(/^(?:https?:\/\/live\.bilibili\.com\/(?:blanc\/)?)?([1-9]\d{0,11})\/?(?:[?#].*)?$/i);
  return room?.[1] || '';
}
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
  if (name === 'live') {
    const room = liveRoom(q.get('room'));
    const keyword = room ? '' : (q.get('keyword') || '').trim();
    const order = room || keyword ? '' : q.get('order') || '';
    return {name,room,keyword,order,page:room ? 1 : positive(q.get('page')),
      folder:order === 'area' && /^[1-9]\d{0,9}$/.test(q.get('folder')) ? q.get('folder') : ''};
  }
  if (!Object.hasOwn(pages, name)) name = 'home';
  if (name === 'watch' && !validId(q.get('id'))) throw new Error('视频编号无效');
  if (name === 'space' && !/^[1-9][0-9]{0,19}$/.test(q.get('mid'))) throw new Error('UP 主编号无效');
  const cloud = name === 'recent' && q.get('order') === 'cloud';
  const users = name === 'search' && (url.pathname === '/upuser' || url.pathname === '/upuser/' || q.get('type') === 'bili_user');
  const ranking = name === 'hot' && q.get('order') === 'rank';
  const rankType = ranking && ['origin','rookie'].includes(q.get('type')) ? q.get('type') : '';
  return {name, id:q.get('id'), p:positive(q.get('p')), t:Math.max(0, Number(q.get('t')) || 0),
    page:cloud && !q.has('offset') ? 1 : positive(q.get('page')), keyword:q.get('keyword') || '', order:q.get('order') || '',
    fromCloud:name === 'watch' && q.get('resume') === 'cloud',
    explicitTime:name === 'watch' && q.has('t') && Number.isFinite(Number(q.get('t'))),
    mid:['space','following'].includes(name) && /^[1-9]\d{0,19}$/.test(q.get('mid')) ? q.get('mid') : '',
    rankType, rid:name === 'home' || (ranking && !rankType) ? partition(q.get('rid')) : '',
    users, tid:name === 'search' && !users ? partition(q.get('tid') || q.get('tids') || q.get('tids_1')) : '',
    duration:name === 'search' && !users && /^[1-4]$/.test(q.get('duration')) ? q.get('duration') : '',
    folder:q.get('folder') || '', offset:q.get('offset') || '',
    list:name === 'watch' && /^(newest|oldest)(:(batch|[a-f0-9]{12}))?$/.test(q.get('list')) ? q.get('list') : ''};
}
// Only public Bilibili parameters belong in a copied URL. Local queue state
// lives in the tab's history, not in the query string.
export function publicUrl(r, audio = false) {
  const url = new URL('https://www.bilibili.com/');
  if (r.name === 'live') {
    const extra = {};
    if (r.room) extra.room = liveRoom(r.room);
    else {
      if (r.keyword) extra.keyword = r.keyword;
      else if (r.order) extra.order = r.order;
      if (r.order === 'area' && r.folder) extra.folder = r.folder;
      if (r.page > 1) extra.page = r.page;
    }
    url.hash = link('live',extra);
    return url.href;
  }
  if (r.name === 'watch') {
    if (!validId(r.id)) throw new Error('视频编号无效');
    url.pathname = '/video/' + r.id + '/';
    if (r.p > 1) url.searchParams.set('p', positive(r.p));
    if (!audio && Number.isFinite(r.t) && r.t >= 1) url.searchParams.set('t',Math.floor(r.t));
    if (audio) url.hash = 'listen';
  } else if (r.name === 'search') {
    url.hostname = 'search.bilibili.com';
    url.pathname = r.users ? '/upuser' : '/all';
    if (r.duration && !r.users) url.searchParams.set('duration',r.duration);
    if (r.tid && !r.users) url.searchParams.set('tids_1',r.tid);
    url.searchParams.set('keyword',r.keyword || '');
    if (r.page > 1) url.searchParams.set('page',r.page);
    if (r.order) url.searchParams.set('order',r.order);
  } else if (r.name !== 'home' || r.page > 1 || r.rid) {
    const extra = {};
    // Leave the account's history cursor out of the shareable address.
    if (r.name === 'recent' && r.order === 'cloud') {
      url.hash = link('recent',{order:'cloud',...(r.page > 1 ? {page:r.page} : {})});
      return url.href;
    }
    if (r.page > 1) extra.page = r.page;
    for (const key of ['folder','offset','order','mid','rid']) if (r[key]) extra[key] = r[key];
    if (r.rankType) extra.type = r.rankType;
    if (r.name === 'space' && r.keyword) extra.keyword = r.keyword;
    url.hash = link(r.name,extra);
  }
  return url.href;
}
export function original(r) {
  if (r.name === 'live') return 'https://live.bilibili.com/' + liveRoom(r.room);
  if (r.name === 'search') {
    const url = new URL(publicUrl(r));
    url.searchParams.set('bs_original','1');
    return url.href;
  }
  const url = new URL({
    hot:'https://www.bilibili.com/v/popular/all/', following:'https://t.bilibili.com/',
    later:'https://www.bilibili.com/watchlater/',
    recent:'https://www.bilibili.com/account/history',
    account:'https://account.bilibili.com/',space:'https://space.bilibili.com/' + r.mid,
    watch:'https://www.bilibili.com/video/' + r.id + '/'
  }[r.name] || 'https://www.bilibili.com/');
  if (r.name === 'watch') {
    url.searchParams.set('p', r.p);
    if (r.t) url.searchParams.set('t', Math.floor(r.t));
  }
  if (r.rid || (r.name === 'hot' && r.order === 'rank')) url.pathname = '/v/popular/rank/all';
  else if (r.name === 'hot' && r.order === 'weekly') url.pathname = '/v/popular/weekly';
  else if (r.name === 'hot' && r.order === 'classic') url.pathname = '/v/popular/history';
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
    aid:v.aid || (/^\d+$/.test(v.id) ? v.id : undefined), mid:v.owner?.mid || v.upper?.mid || v.mid,
    author: v.owner?.name || v.upper?.name || v.author || '', pic:v.pic || v.cover,
    duration: seconds, views:v.stat?.view ?? v.cnt_info?.play ?? v.play, date:v.pubdate || v.created,
    danmaku:v.stat?.danmaku ?? v.cnt_info?.danmaku ?? v.video_review
  };
}
export function playable(items) {
  return items.filter(v => v && (!v.goto || v.goto === 'av') && !v.is_ad && !v.ad_info)
    .map(normalize).filter(v => validId(v.id));
}
export function filterVideos(items, keywords = []) {
  if (!keywords.length) return items;
  return items.filter(v => {
    const text = (v.title + ' ' + v.author).toLowerCase();
    return !keywords.some(word => text.includes(word.toLowerCase()));
  });
}
// A rank response is a finite, already curated set. Reuse just the current
// partition while paging or sorting it. Never cache account/search requests.
let ranking;
async function ranked(r, signal) {
  const rid = r.rid || 0;
  const type = r.rankType || 'all';
  if (!ranking || ranking.rid !== rid || ranking.type !== type || ranking.until < Date.now()) {
    const data = await request('/x/web-interface/ranking/v2',{rid,type},signal);
    signal?.throwIfAborted();
    ranking = {rid,type,items:playable(data.list || []).slice(0,100),until:Date.now()+60000};
  }
  const items = ranking.items.slice();
  if (r.name === 'home') {
    const key = r.order === 'click' ? 'views' : r.order === 'dm' ? 'danmaku' : 'date';
    items.sort((a,b)=>(b[key] || 0)-(a[key] || 0));
  }
  const start = (r.page-1)*20;
  return {items:items.slice(start,start+20).map((v,i)=>({...v,rank:start+i+1})),more:items.length > start+20};
}
export async function browse(r, signal) {
  const {page, keyword, order, name} = r;
  if ((name === 'home' && r.rid) || (name === 'hot' && order === 'rank')) return ranked(r,signal);
  if (name === 'home') {
    const data = await request('/x/web-interface/index/top/feed/rcmd', {
      feed_version:'V8', fresh_idx:page, fresh_type:page === 1 ? 3 : 4, ps:16, version:1
    }, signal);
    return {items:playable((data.item || []).slice(0,16)), more:!!data.item?.length && !data.no_more};
  }
  if (name === 'hot') {
    if (['classic','weekly'].includes(order)) {
      const extra = {};
      let data;
      if (order === 'weekly') {
        const {list} = await request('/x/web-interface/popular/series/list',{},signal);
        if (!list?.length) throw new Error('暂无每周必看');
        extra.series = list.map(({name,number})=>({name,number}));
        extra.number = (list.find(v=>String(v.number)===r.folder) || list[0]).number;
        data = await request('/x/web-interface/popular/series/one',{number:extra.number},signal);
      } else data = await request('/x/web-interface/popular/precious',{},signal);
      const items = playable(data.list || []);
      const start = (page-1)*20;
      return {...extra,items:items.slice(start,start+20),more:items.length > start+20};
    }
    const data = await request('/x/web-interface/popular', {pn:page, ps:16}, signal);
    return {items:playable((data.list || []).slice(0,16)), more:!!data.list?.length && !data.no_more};
  }
  if (name === 'search') {
    const params = {search_type:'video',keyword,page,order};
    if (r.duration) params.duration = r.duration;
    if (r.tid) params.tids = r.tid;
    const data = await request('/x/web-interface/search/type', params, signal);
    return {items:playable(data.result || []), more:page < data.numPages};
  }
  const {library} = await import('./library.js');
  return library(r, signal);
}
