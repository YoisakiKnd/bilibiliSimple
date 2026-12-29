import {cover, liveRoom} from './catalog.js';

// No live-site host permission. Only fixed, validated operations are handled
// by the www host. Stop pending reads when their owning pane goes away.
export async function api(action,signal,room,extra={}) {
  const tab = await chrome.tabs.getCurrent();
  signal.throwIfAborted();
  const requestId = crypto.randomUUID();
  const send = fields => chrome.tabs.sendMessage(tab.id,{...fields,type:'light-live',requestId},{frameId:0}).catch(()=>null);
  const cancel = () => send({action:'cancel'});
  if (action !== 'speak') signal.addEventListener('abort',cancel,{once:true});
  const response = await send({...extra,action,room});
  signal.removeEventListener('abort',cancel);
  signal.throwIfAborted();
  if (!response?.data) throw new Error(response?.error || (action === 'speak' ? '结果未知，请先在原版核对' : '请从轻站首页进入直播，或刷新后重试'));
  return response.data;
}
export const plain = value => String(value || '').replace(/<[^>]*>/g,'').replaceAll('&amp;','&').replaceAll('&nbsp;',' ').trim();
export function rooms(rows) {
  const result = [], seen = new Set();
  for (const row of rows) {
    const roomid = liveRoom(row?.roomid || row?.room_id || row?.roomId);
    if (!roomid || seen.has(roomid)) continue;
    seen.add(roomid);
    result.push({roomid,title:plain(row.title),uname:plain(row.uname || row.user_name),
      area_name:plain(row.area_v2_name || row.area_name || row.areaName),
      cover:cover(row.cover || row.user_cover || row.keyframe || row.pic),
      live_status:row.live_status ?? row.liveStatus,at:row.at,watched:row.watched_show?.text_small});
  }
  return result;
}
export function record(key,row,now=Date.now()) {
  if (key === 'liveHistory' && localStorage.privateMode === 'on') return;
  const entries = JSON.parse(localStorage[key] || '[]').filter(v=>String(v.roomid) !== row.roomid);
  // Keep only public metadata. A previous visit is not evidence the room
  // is still live, and the CDN request and its credentials never belong here.
  const {roomid,title,uname,area_name} = row;
  entries.unshift({roomid,title,uname,area_name,cover:cover(row.cover),at:now});
  localStorage[key] = JSON.stringify(entries.slice(0,80));
}
export function sectionParent(section) {
  try {
    const url = new URL(section.module_info?.link);
    const id = url.searchParams.get('parentAreaId');
    if (url.origin === 'https://live.bilibili.com' && /^[1-9]\d{0,4}$/.test(id)) return id;
  } catch { /* older index responses omit the link */ }
  return '';
}
export function hasMore(data,page,rows) {
  if (data.has_more != null) return Boolean(Number(data.has_more));
  if (data.numPages != null) return page < Number(data.numPages);
  const total = data.total ?? data.total_count ?? data.count;
  return total == null ? rows.length >= 20 : page*20 < Number(total);
}
