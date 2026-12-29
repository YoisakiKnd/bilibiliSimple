import {request} from './bili.js';
import {playable, normalize, validId} from './catalog.js';
import {ordered} from './queue.js';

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
    duration, t:complete ? 0 : Math.max(0,progress), complete, cloud:true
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

// Account APIs are read-only and only requested when their page is opened.
export async function library(r, signal) {
  if (r.name === 'recent' && r.order === 'cloud') return cloudHistory(r, signal);
  if (r.name === 'queue' || r.name === 'recent') {
    const order = r.name === 'queue' && r.order === 'oldest' ? 'oldest' : 'newest';
    const key = r.name === 'recent' && r.order === 'audio' ? 'historyList' : r.name;
    const local = ordered(JSON.parse(localStorage[key] || '[]'),order);
    const start = (r.page - 1) * 16;
    return {items:local.slice(start, start + 16), more:local.length > start + 16, first:local[0], order};
  }
  if (r.name === 'following') {
    const data = await request('/x/polymer/web-dynamic/v1/feed/all', {type:'video', offset:r.offset}, signal);
    const items = [];
    for (const post of data.items || []) {
      const archive = post.modules?.module_dynamic?.major?.archive;
      if (!validId(archive?.bvid)) continue;
      const author = post.modules.module_author;
      items.push(normalize({...archive, mid:author?.mid, author:author?.name, pubdate:author?.pub_ts, duration:archive.duration_text}));
    }
    return {items, more:data.has_more && !!data.offset && data.offset !== r.offset, offset:data.offset};
  }
  if (r.name === 'later') {
    const data = await request('/x/v2/history/toview/web', {pn:r.page, ps:16}, signal);
    const list = data.list || [];
    const start = list.length > 16 ? (r.page-1)*16 : 0;
    return {items:playable(list.slice(start, start+16)), more:r.page*16 < data.count};
  }
  if (r.name === 'fav') {
    const user = await request('/x/web-interface/nav', {}, signal);
    if (!user.isLogin) throw new Error('请先登录 B 站');
    const {list} = await request('/x/v3/fav/folder/created/list-all', {up_mid:user.mid}, signal);
    if (!list?.length) return {items:[]};
    const folder = list.find(f => String(f.id) === r.folder) || list[0];
    const data = await request('/x/v3/fav/resource/list', {media_id:folder.id, pn:r.page, ps:16}, signal);
    return {items:playable(data.medias || []), folders:list, folder:folder.id, more:data.has_more,
      native:'https://space.bilibili.com/' + user.mid + '/favlist?fid=' + folder.id};
  }
  return {items:[]};
}
