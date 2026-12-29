import {features, navigation} from './features.js';
import {commit, defaults} from './preferences.js';

export const maxBytes = 8 * 1024 * 1024;
const format = 'bilibili-simple';
const version = 1;
const navIds = Object.values(navigation).flat();
const flag = x => typeof x === 'boolean';
const oneOf = (...values) => x => values.includes(x);
const onOff = oneOf('on','off');
const match = pattern => x => typeof x === 'string' && pattern.test(x);
const integer = x => Number.isSafeInteger(x) && x >= 0;
const count = x => integer(x) || match(/^\d{1,20}$/)(x);
const seconds = x => Number.isFinite(x) && x >= 0 && x <= 31536000;
const text = limit => x => typeof x === 'string' && x.length <= limit &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(x) &&
  !/(?:SESSDATA|bili_jct|access_key|token|csrf|authorization|cookie|password)\s*[:=]/i.test(x);
const list = (max,valid) => x => Array.isArray(x) && x.length <= max && x.every(valid);
const ids = allowed => x => list(allowed.length,id => allowed.includes(id))(x) && new Set(x).size === x.length;
const switches = names => Object.fromEntries(names.map(id => [id,flag]));
const toggleFields = {
  takeover:switches(['home','watch','search']),
  modules:switches(Object.keys(features).filter(key => !features[key].required))
};
const options = {
  theme:oneOf('auto','light','dark'), compact:flag, sidebarCollapsed:flag,
  blocked:list(500,x => text(200)(x) && !!x.trim()),
  navOrder:ids(navIds), hiddenNav:ids(navIds.filter(id => id !== 'home')),
  saveSearchHistory:flag, searchSuggestions:flag,
  takeover:x => valid(x,toggleFields.takeover), modules:x => valid(x,toggleFields.modules)
};
const decimal = (min,max) => x => match(/^\d{1,3}(?:\.\d{1,20})?$/)(x) && +x >= min && +x <= max;
const quality = match(/^\d{1,6}$/);
const audioQuality = x => x === 'auto' || quality(x);
const player = {
  privateMode:onOff, continuousFeed:onOff, speed:decimal(0.5,3), volume:decimal(0,1),
  mode:oneOf('loop','next','stop','repeat','shuffle'), quality,
  audioQuality, liveQuality:quality, liveCatchup:onOff,
  watchAudio:audioQuality, watchCodec:oneOf('auto','avc','hevc','av1','mp4'), watchMode:oneOf('next','stop','loop'),
  danmaku:onOff, dmDensity:oneOf('3','6','10'), dmOpacity:decimal(20,100), dmWords:text(300),
  dmArea:oneOf('25','50','75','100'), dmSize:oneOf('0.8','1','1.25','1.5'),
  dmSpeed:oneOf('0.75','1','1.25','1.5','2'), dmScroll:onOff, dmTop:onOff, dmBottom:onOff,
  dmColored:onOff, dmDedupe:onOff, commentWords:text(300)
};

// Cover metadata only: strip query strings, credentials, transforms and
// fragments on export. Imported files cannot supply a media or API endpoint.
function cover(value) {
  if (!value || typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value,'https://www.bilibili.com/');
    if (/^https?:$/.test(url.protocol) && url.hostname.endsWith('.hdslb.com')) {
      const path = url.pathname.split('@')[0];
      if (/^\/[\w./-]+$/.test(path)) return 'https://' + url.hostname + path;
    }
  } catch { /* optional image */ }
  return '';
}
const image = x => text(2048)(x) && cover(x) === x;
const video = {
  id:match(/^(?:BV[\da-z]{10}|av\d{1,20})$/i), title:text(1024), author:text(256),
  p:x => integer(x) && x > 0 && x <= 100000, t:seconds, duration:seconds,
  pic:image, mid:count, aid:count, views:count, date:integer, at:integer, complete:flag
};
const room = {
  roomid:match(/^[1-9]\d{0,11}$/), title:text(1024), uname:text(256),
  area_name:text(256), cover:image, at:integer
};
const videos = n => list(n,x => valid(x,video,['id','title']));
const unique = (rows,key) => new Set(rows.map(row => row[key])).size === rows.length;
const queue = rows => videos(300)(rows) && unique(rows,'id');
const rooms = rows => list(80,x => valid(x,room,['roomid','title']))(rows) && unique(rows,'roomid');
const playlist = {
  id:match(/^[a-f0-9]{12}$/), name:x => text(32)(x) && x !== '默认清单' && !!x && x === x.trim(), items:queue
};
const history = {
  recent:videos(80), liveHistory:rooms,
  historyList:list(30,x => valid(x,video,['id','title','p','t']))
};
const lists = {
  queue, liveRooms:rooms,
  playlists:x => list(30,item => valid(item,playlist,Object.keys(playlist)))(x) &&
    unique(x,'id') && unique(x,'name')
};

function valid(value,fields,required = []) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    required.every(key => Object.hasOwn(value,key)) &&
    Object.keys(value).every(key => Object.hasOwn(fields,key) && fields[key](value[key]));
}
function check(data) {
  const schema = {
    format:oneOf(format), version:oneOf(version), settings:x => valid(x,options,Object.keys(options)),
    player:x => valid(x,player), history:x => valid(x,history,Object.keys(history)),
    lists:x => valid(x,lists,Object.keys(lists))
  };
  if (!valid(data,schema,Object.keys(schema))) throw new Error('不是有效的轻站备份，或版本不受支持');
  return data;
}

export function parseBackup(source) {
  if (typeof source !== 'string' || source.length > maxBytes || new Blob([source]).size > maxBytes) throw new Error('备份过大');
  return check(JSON.parse(source));
}

// Never serialize localStorage, chrome.storage or arbitrary API records whole.
// Intentionally omit search queries, session caches, CDN choice and update data.
function pick(row,fields) {
  const out = {};
  for (const [key,accept] of Object.entries(fields)) {
    if (!Object.hasOwn(row,key)) continue;
    const value = accept === image ? cover(row[key]) : row[key];
    if (accept(value)) out[key] = value;
  }
  return out;
}
function read(key) {
  return JSON.parse(localStorage.getItem(key) ?? '[]');
}
export async function buildBackup() {
  const settings = await chrome.storage.local.get(defaults);
  for (const [key,fields] of Object.entries(toggleFields)) settings[key] = pick(settings[key],fields);
  const prefs = {};
  for (const key of Object.keys(player)) {
    const value = localStorage.getItem(key);
    if (value !== null) prefs[key] = value;
  }
  const items = rows => rows.map(row => pick(row,video));
  const live = key => read(key).map(row => pick(row,room));
  const playlists = read('playlists').map(({id,name,items:rows}) => ({id,name,items:items(rows)}));
  const data = check({format, version, settings, player:prefs,
    history:{recent:items(read('recent')),historyList:items(read('historyList')),liveHistory:live('liveHistory')},
    lists:{queue:items(read('queue')),liveRooms:live('liveRooms'),playlists}
  });
  const file = new Blob([JSON.stringify(data)],{type:'application/json'});
  if (file.size > maxBytes) throw new Error('备份过大');
  return file;
}

function playerValues(values) {
  return Object.fromEntries(Object.keys(player).map(key => [key,values[key] ?? null]));
}
export async function restore(data,selection) {
  check(data);
  const local = selection.settings ? playerValues(data.player) : {};
  for (const group of ['history','lists']) {
    if (selection[group]) for (const [key,rows] of Object.entries(data[group])) local[key] = JSON.stringify(rows);
  }
  const changes = selection.settings ? data.settings : {};
  await commit(changes,local);
  return changes;
}
export async function reset() {
  await commit(defaults,{...playerValues({}),liveLine:null});
  return structuredClone(defaults);
}
