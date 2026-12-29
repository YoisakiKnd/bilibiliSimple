import {request} from './bili.js';
import {playable,liveRoom} from './catalog.js';

export const uploadOrders = [['pubdate','最新发布'],['click','最多播放'],['stow','最多收藏']];
export async function uploads(r,signal) {
  const order = uploadOrders.some(([key]) => key === r.folder) ? r.folder : 'pubdate';
  const params = {mid:r.mid,pn:r.page,ps:20,order};
  if (r.keyword) params.keyword = r.keyword.slice(0,100);
  const data = await request('/x/space/arc/search',params,signal);
  const items = playable((data.list?.vlist || []).map(v => ({...v,mid:r.mid,duration:v.length ?? v.duration,pubdate:v.created})));
  return {items,more:r.page*20 < data.page?.count};
}
export function roomInfo(data) {
  const live = data?.live_room || data?.card?.live_room;
  const room = liveRoom(live?.roomid || live?.room_id || data?.roomid);
  return room && {room,online:Number(live?.liveStatus ?? live?.live_status) === 1};
}
export async function collections(r,signal) {
  const params = {mid:r.mid,page_num:r.page,page_size:20};
  if (!r.folder) {
    const data = await request('/x/polymer/web-space/seasons_series_list',params,signal);
    const lists = data.items_lists || {};
    const folders = [];
    for (const kind of ['season','series']) {
      for (const row of lists[kind+'_list'] || []) {
        const meta = row.meta;
        const id = meta?.[kind+'_id'];
        if (!/^[1-9]\d{0,19}$/.test(id)) continue;
        folders.push({id:kind+':'+id,title:meta.name,total:meta.total,cover:meta.cover || row.archives?.[0]?.pic});
      }
    }
    return {folders,more:r.page*20 < lists.page?.total};
  }
  const match = r.folder.match(/^(season|series):([1-9]\d{0,19})$/);
  if (!match) throw new Error('合集编号无效');
  const [,kind,id] = match;
  const data = kind === 'season'
    ? await request('/x/polymer/web-space/seasons_archives_list',{...params,season_id:id},signal)
    : await request('/x/series/archives',{mid:r.mid,series_id:id,pn:r.page,ps:20,sort:'asc'},signal);
  const items = playable((data.archives || []).map(v => ({...v,mid:r.mid})));
  return {items,title:data.meta?.name,more:r.page*20 < data.page?.total};
}
