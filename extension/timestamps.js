import {link, validId} from './catalog.js';

// Turn recognized IDs/URLs into local routes, never arbitrary navigation.
export function siteLink(value) {
  if (validId(value)) return link('watch',{id:value});
  if (!/^https?:\/\//i.test(value)) return;
  let url;
  try { url = new URL(value); } catch { return; }
  if (url.username || url.password || url.port) return;
  const {hostname,pathname,searchParams} = url;
  const id = pathname.match(/^\/video\/([^/]+)\/?$/)?.[1];
  if (['www.bilibili.com','m.bilibili.com','bilibili.com'].includes(hostname) && validId(id)) {
    const args = {id};
    for (const key of ['p','t']) {
      const n = Number(searchParams.get(key));
      if (Number.isSafeInteger(n) && n > 0) args[key] = n;
    }
    return link('watch',args);
  }
  const num = pathname.match(/^\/([1-9]\d{0,19})\/?$/)?.[1];
  if (num && hostname === 'space.bilibili.com') return link('space',{mid:num});
  if (num && num.length <= 12 && hostname === 'live.bilibili.com') return link('live',{room:num});
}

// Only link plain video timestamps. All text stays text, never HTML.
export function timestamps(text) {
  const matches = [];
  for (const match of text.matchAll(/(?<!\d[:：]?)(?:(\d{1,2})[:：]([0-5]\d)|(\d{1,3}))[:：]([0-5]\d)(?![:：]?\d)/g)) {
    const [,hour,minute,total,second] = match;
    matches.push({index:match.index,label:match[0],seconds:(Number(hour)||0)*3600 + Number(minute ?? total)*60 + Number(second)});
  }
  return matches;
}

export function timedText(text,video,plain = value => value) {
  const p = document.createElement('p');
  let start = 0;
  for (const {index,label,seconds} of timestamps(text).slice(0,100)) {
    if (seconds >= video.duration) continue;
    const seek = document.createElement('button');
    seek.className = 'time-link';
    seek.textContent = label;
    seek.title = '跳转到 ' + label;
    seek.onclick = () => {
      if (seconds < video.duration) {
        video.currentTime = seconds;
        video.scrollIntoView({block:'nearest'});
      }
    };
    p.append(plain(text.slice(start,index)),seek);
    start = index + label.length;
  }
  p.append(plain(text.slice(start)));
  return p;
}
