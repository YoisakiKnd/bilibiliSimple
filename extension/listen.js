import {request} from './bili.js';
import {validId} from './catalog.js';

// Keep only what the listener needs from the existing view request. In
// particular no covers, requests for adjacent chapters, or extra season API.
export async function listenInfo(id, signal) {
  const query = /^av/i.test(id) ? {aid:id.slice(2)} : {bvid:id};
  const data = await request('/x/web-interface/view',query,signal);
  if (!validId(data.bvid) || !data.pages?.length || data.redirect_url) {
    throw new Error('暂不支持此类视频，请返回原网页播放');
  }
  const entries = new Map();
  for (const section of data.ugc_season?.sections || []) {
    for (const episode of section.episodes || []) {
      const bv = episode.bvid || episode.arc?.bvid;
      if (!validId(bv) || entries.has(bv)) continue;
      entries.set(bv,{id:bv, title:episode.title || episode.arc?.title || bv});
    }
  }
  // Preserve av aliases in history and links, use BV for playurl.
  if (entries.has(data.bvid)) entries.get(data.bvid).id = id;
  return {id:data.bvid, title:data.title, author:data.owner?.name || '哔哩哔哩',
    pages:data.pages.map(({cid,part}) => ({cid,part})), season:data.ugc_season?.title,
    episodes:entries.size > 1 && entries.has(data.bvid) ? [...entries.values()] : []};
}

function mirror(raw) {
  try {
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port ||
        !/\.bilivideo\.(com|cn|net)$/.test(url.hostname)) return;
    url.protocol = 'https:';
    return url.href;
  } catch { /* ignore malformed backup URLs */ }
}

// Same independent AAC tracks as bili.audioSources, but retain quality and
// mirror boundaries. Ignore durl, video, and any muxed or unsupported format.
export function audioTracks(dash) {
  const tracks = new Map();
  for (const a of Array.isArray(dash?.audio) ? dash.audio : []) {
    if (!a || (a.codecs && !/^mp4a(?:\.[\d.]+)?$/i.test(a.codecs)) ||
        !/^audio\//i.test(a.mimeType || a.mime_type || 'audio/mp4')) continue;
    const backups = a.backupUrl || a.backup_url;
    const urls = [a.baseUrl || a.base_url, ...(Array.isArray(backups) ? backups : [])].map(mirror).filter(Boolean);
    if (!urls.length) continue;
    const bandwidth = Number(a.bandwidth) || 0;
    const id = String(Number(a.id) || bandwidth || 0);
    const kbps = Math.round(bandwidth / 1000);
    const label = kbps ? kbps + ' kbps' : ({30280:'高音质',30232:'标准',30216:'省流'})[id] || 'AAC';
    const existing = tracks.get(id);
    tracks.set(id,{id,bandwidth,label,urls:[...new Set([...(existing?.urls || []),...urls])]});
  }
  return [...tracks.values()].sort((a,b) => b.bandwidth - a.bandwidth || b.id - a.id);
}

export async function listenTracks(bvid, cid, signal) {
  const {dash} = await request('/x/player/playurl',{bvid,cid,fnval:16,fnver:0,fourk:1},signal);
  const tracks = audioTracks(dash);
  if (!tracks.length) throw new Error('没有可用的独立音轨，请返回原网页播放');
  return tracks;
}

// Shuffle a whole list (or the parts of a single video) without repeats
// within a round. Keep a bounded back stack, not a cache of future media.
export class Shuffle {
  remaining = [];
  past = [];
  choose(keys, current, direction) {
    if (direction < 0) {
      while (this.past.length) {
        const key = this.past.pop();
        if (key !== current && keys.includes(key)) {
          this.remaining.unshift(current);
          return key;
        }
      }
      return keys[(keys.indexOf(current) + keys.length - 1) % keys.length];
    }
    this.past.push(current);
    if (this.past.length > 300) this.past.shift();
    const valid = new Set(keys);
    this.remaining = this.remaining.filter(k => k !== current && valid.has(k));
    if (!this.remaining.length) {
      this.remaining = keys.filter(k => k !== current);
      for (let i = this.remaining.length - 1; i > 0; --i) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.remaining[i],this.remaining[j]] = [this.remaining[j],this.remaining[i]];
      }
    }
    return this.remaining.shift() ?? current;
  }
}

export function step({id,p}, count, items, direction, mode, shuffle) {
  const wrap = mode === 'repeat' || mode === 'shuffle';
  const index = items.findIndex(v => v.id === id);
  if (items.length && index < 0) return;
  if (mode === 'shuffle' && items.length < 2 && count > 1) {
    const parts = Array.from({length:count},(_,i) => i + 1);
    return {id,p:shuffle.choose(parts,p,direction)};
  }
  if (p + direction >= 1 && p + direction <= count) return {id,p:p+direction};
  if (!items.length) return wrap ? {id,p:direction > 0 ? 1 : count} : undefined;
  let item;
  if (mode === 'shuffle') {
    const next = shuffle.choose(items.map(v => v.id),id,direction);
    item = items.find(v => v.id === next);
  } else {
    item = items[index + direction] || (wrap && items.at(direction > 0 ? 0 : -1));
  }
  if (item) return {id:item.id,p:item.p || 1};
}
