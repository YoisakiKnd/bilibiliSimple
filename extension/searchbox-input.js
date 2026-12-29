import {parseInput} from './bili.js';
import {liveRoom, link, original, publicUrl} from './catalog.js';

// Never resolve a pasted URL in the background. Open only a reconstructed
// destination, not a user-controlled redirect, port, query or credentials.
export function searchTarget(text, {takeover = {}, modules = {}} = {}, type = 'video') {
  const value = text.trim();
  if (!value) return null;
  const uid = value.match(/^uid\s*[:：]?\s*([1-9]\d{0,19})$/i)?.[1];
  if (uid) return {href:link('space',{mid:uid})};
  const room = value.match(/^直播间\s*[:：]?\s*([1-9]\d{0,11})$/)?.[1];
  if (room) return live(room);
  function live(room) {
    return {href:modules.live === false ? original({name:'live',room}) : link('live',{room})};
  }
  function search(keyword, params = {}) {
    if (!keyword) return null;
    const users = params.type === 'bili_user';
    const href = takeover.search === false
      ? original({name:'search',keyword,page:1,...params,users}) : link('search',{keyword,...params});
    return {href,keyword};
  }
  const short = value.match(/(?:^|\s|】)(?:https?:\/\/)?b23\.tv\/([A-Za-z0-9_-]{1,64})\/?(?:[?#]\S*)?$/i);
  if (short) return {href:'https://b23.tv/' + short[1]};
  let input = value;
  if (/^(?:(?:www|m|live|space|search)\.)?bilibili\.com\//i.test(input)) input = 'https://' + input;
  if (/^https?:\/\//i.test(input)) {
    if (/\s|\\/.test(input)) return null;
    let u;
    try { u = new URL(input); } catch { return null; }
    if (u.username || u.password || u.port) return null;
    const space = u.hostname === 'space.bilibili.com' ? u.pathname : '';
    const mobile = u.hostname === 'm.bilibili.com' ? u.pathname : '';
    const mid = space.match(/^\/([1-9]\d{0,19})(?:\/|$)/)?.[1] || mobile.match(/^\/space\/([1-9]\d{0,19})(?:\/|$)/)?.[1];
    if (mid) return {href:link('space',{mid})};
    if (u.hostname === 'live.bilibili.com' && liveRoom(input)) return live(liveRoom(input));
    if (u.hostname === 'search.bilibili.com' && /^\/(all|video|upuser)\/?$/.test(u.pathname)) {
      const q = u.searchParams;
      const params = {};
      if (u.pathname.startsWith('/upuser') || q.get('type') === 'bili_user') params.type = 'bili_user';
      else {
        if (/^[1-4]$/.test(q.get('duration'))) params.duration = q.get('duration');
        const tid = q.get('tid') || q.get('tids') || q.get('tids_1');
        if (/^[1-9]\d{0,3}$/.test(tid)) params.tid = tid;
        if (['click','pubdate','stow','dm'].includes(q.get('order'))) params.order = q.get('order');
      }
      if (/^[1-9]\d{0,4}$/.test(q.get('page'))) params.page = q.get('page');
      return search(q.get('keyword')?.trim(),params);
    }
  }
  if (/^(?:https?:\/\/|BV[\da-z]{10}(?:[/?#]|$)|av\d+(?:[/?#]|$))/i.test(input)) {
    let data;
    try { data = parseInput(input); } catch { return null; }
    if (!Number.isSafeInteger(data.p) || data.p < 1) data.p = 1;
    if (!Number.isFinite(data.t) || data.t < 0 || !/[?&]t=/.test(input)) delete data.t;
    const video = {name:'watch',...data};
    if (input.endsWith('#listen') && modules.listen !== false) return {href:publicUrl(video) + '#listen'};
    return {href:takeover.watch === false ? original(video) : link('watch',data)};
  }
  if (/^(?:[a-z][\w+.-]*:\/\/|javascript:|data:|\/\/|b23\.tv\/)/i.test(input)) return null;
  if (type === 'live' && modules.live !== false) return {href:link('live',{keyword:value}),keyword:value};
  return search(value,type === 'user' ? {type:'bili_user'} : {});
}
