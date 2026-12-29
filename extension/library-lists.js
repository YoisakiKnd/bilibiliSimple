import {validId} from './catalog.js';

// Keep the original queue key and order. Never migrate, truncate or replace a
// list just because another tab opened a different (or now deleted) folder.
function read(key) {
  const items = JSON.parse(localStorage.getItem(key) ?? '[]');
  if (!Array.isArray(items)) throw new Error('无法读取本地清单');
  return items;
}
export function playlists() {
  const lists = read('playlists');
  const ids = new Set();
  for (const list of lists) {
    if (!/^[a-f0-9]{12}$/.test(list?.id) || ids.has(list.id) || typeof list.name !== 'string' || !Array.isArray(list.items)) {
      throw new Error('清单数据异常，请检查备份');
    }
    ids.add(list.id);
  }
  return lists;
}
function find(lists,id) {
  const list = lists.find(row => row.id === id);
  if (!list) throw new Error('清单已不存在，请重新选择');
  return list;
}
export function queueItems(id) {
  return id ? find(playlists(),id).items : read('queue');
}
function write(key,items) {
  try { localStorage.setItem(key,JSON.stringify(items)); }
  catch { throw new Error('无法保存，检查本地存储空间后重试'); }
}
export function nameList(name,id = '',items = []) {
  const lists = playlists();
  name = name.trim();
  if (!name || name.length > 32) throw new Error('清单名需为 1–32 个字符');
  if (name === '默认清单' || lists.some(l => l.name === name && l.id !== id)) throw new Error('清单名已存在');
  if (id) find(lists,id).name = name;
  else {
    if (lists.length >= 30) throw new Error('最多新建 30 份清单');
    id = crypto.randomUUID().replaceAll('-','').slice(0,12);
    lists.push({id,name,items:mergeItems([],items)});
  }
  write('playlists',lists);
  return id;
}
export function deleteList(id) {
  const lists = playlists();
  find(lists,id);
  write('playlists',lists.filter(l => l.id !== id));
}
export function mergeItems(items,added) {
  const seen = new Set(items.map(v => v.id));
  const fresh = [];
  for (const v of added) {
    if (!validId(v.id) || seen.has(v.id)) continue;
    seen.add(v.id);
    const {id,p,title,pic,author,mid,duration,aid} = v;
    fresh.push({id,p,title,pic,author,mid,duration,aid});
  }
  if (items.length + fresh.length > 300) throw new Error('每份清单最多 300 条，请减少选择或新建清单');
  return [...fresh,...items];
}
export function editList(id,edit) {
  if (!id) return write('queue',edit(queueItems('')));
  const lists = playlists();
  const list = find(lists,id);
  list.items = edit(list.items);
  write('playlists',lists);
}
export function moveItem(items,id,delta) {
  const index = items.findIndex(v => v.id === id);
  if (index >= 0 && items[index+delta]) {
    const [item] = items.splice(index,1);
    items.splice(index+delta,0,item);
  }
  return items;
}
