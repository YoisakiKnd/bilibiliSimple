import {request} from './bili.js';
import {playable, normalize, validId, liveRoom} from './catalog.js';
import {ordered} from './queue.js';
import {queueItems} from './library-lists.js';

// UI stays out of the data-only imports used by catalog and unit tests.
let pageModule;
export async function libraryFeed(main,r,opts,signal,pager,render) {
  pageModule ||= await import('./library-page.js');
  if (!signal.aborted) await pageModule.libraryPage(main,r,opts,signal,pager,render);
  return true;
}
export async function saveToList(items) {
  const menu = await import('./library-manage.js');
  menu.saveToList(items);
}

export function historyKey(order) {
  return order === 'live' ? 'liveHistory' : order === 'audio' ? 'historyList' : 'recent';
}

export function localPage(all,page) {
  const start = (page-1)*16;
  return {all,items:all.slice(start,start+16),more:all.length > start+16,first:all[0]};
}

// Return only the display and resume fields for normal video posts. A -1
// progress is a completed video, not a negative seek or a local resume.
export function cloudVideo(row) {
  const h = row?.history;
  if (h?.business !== 'archive' || !validId(h.bvid)) return null;
  const duration = Math.max(0,Number(row.duration) || 0);
  const progress = Math.floor(Number(row.progress) || 0);
  const complete = progress === -1 || (duration > 0 && progress >= duration);
  const p = Number.isSafeInteger(+h.page) && +h.page > 0 ? +h.page : 1;
  return {
    id:h.bvid, p, title:row.title || h.part || h.bvid, pic:row.cover, author:row.author_name || '',
    duration, t:complete ? 0 : Math.max(0,progress), complete, cloud:true, at:Number(row.view_at)*1000 || 0
  };
}

async function cloudHistory(r, signal) {
  const params = {type:'archive',ps:16};
  if (r.offset) {
    if (!/^\d{1,20}:\d{1,12}$/.test(r.offset)) throw new Error('历史分页已失效，请从第一页重新打开');
    const [max,view_at] = r.offset.split(':');
    Object.assign(params,{max,view_at,business:'archive'});
  }
  const {list = [], cursor} = await request('/x/web-interface/history/cursor',params,signal);
  const items = list.map(cloudVideo).filter(Boolean);
  const offset = cursor?.max > 0 && cursor.view_at > 0 ? cursor.max + ':' + cursor.view_at : '';
  return {items, offset, more:!!offset && offset !== r.offset && list.length > 0};
}

export async function following(r,signal) {
  const params = {offset:r.offset};
  if (r.order !== 'all') params.type = 'video';
  if (r.mid) params.host_mid = r.mid;
  const data = await request('/x/polymer/web-dynamic/v1/feed/all',params,signal);
  const authors = new Map();
  const items = [];
  for (const post of data.items || []) {
    const author = post.modules?.module_author;
    if (author?.mid) authors.set(String(author.mid),author.name);
    if (r.mid && String(author?.mid) !== r.mid) continue;
    if (r.order === 'all') items.push(post);
    else {
      const archive = post.modules?.module_dynamic?.major?.archive;
      if (validId(archive?.bvid)) items.push(normalize({...archive,mid:author?.mid,author:author?.name,
        pubdate:author?.pub_ts,duration:archive.duration_text}));
    }
  }
  const offset = String(data.offset || '');
  return {items,authors,more:data.has_more && !!offset && offset !== r.offset,offset};
}

// Account APIs are read-only and only requested when their page is opened.
export async function library(r, signal) {
  if (r.name === 'recent' && r.order === 'cloud') return cloudHistory(r, signal);
  if (r.name === 'queue' || r.name === 'recent') {
    const order = r.name === 'queue' && r.order === 'oldest' ? 'oldest' : 'newest';
    const local = r.name === 'queue' ? queueItems(r.folder) : JSON.parse(localStorage[historyKey(r.order)] || '[]');
    const items = local.filter(v => r.name === 'recent' && r.order === 'live' ? liveRoom(v?.roomid) : validId(v?.id));
    return {...localPage(ordered(items,order),r.page),order};
  }
  if (r.name === 'following') return following(r,signal);
  if (r.name === 'later') {
    const data = await request('/x/v2/history/toview/web', {pn:r.page, ps:16}, signal);
    const list = data.list || [];
    const items = list.flatMap(row => {
      const [v] = playable([row]);
      if (!v) return [];
      const progress = Math.floor(Number(row.progress) || 0);
      const complete = progress === -1 || (v.duration > 0 && progress >= v.duration);
      return [{...v,complete,t:!complete && progress > 0 ? progress : undefined}];
    });
    // Some responses contain the entire list regardless of pn/ps.
    if (list.length > 16 || (r.page === 1 && list.length >= (data.count ?? 0))) return localPage(items,r.page);
    return {items,more:r.page*16 < data.count};
  }
  if (r.name === 'fav') {
    const user = await request('/x/web-interface/nav', {}, signal);
    if (!user.isLogin) throw new Error('请先登录 B 站');
    const {list} = await request('/x/v3/fav/folder/created/list-all', {up_mid:user.mid}, signal);
    if (!list?.length) return {items:[]};
    const folder = list.find(f => String(f.id) === r.folder) || list[0];
    const params = {media_id:folder.id,pn:r.page,ps:16};
    if (['view','pubtime'].includes(r.order)) params.order = r.order;
    if (r.keyword) params.keyword = r.keyword.slice(0,100);
    const data = await request('/x/v3/fav/resource/list',params,signal);
    return {items:playable((data.medias || []).filter(v => !v?.type || v.type === 2)), folders:list, folder:folder.id, more:data.has_more,
      native:'https://space.bilibili.com/' + user.mid + '/favlist?fid=' + folder.id};
  }
  return {items:[]};
}
