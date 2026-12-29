import assert from 'node:assert/strict';
import {test} from 'node:test';
import {library,following} from '../extension/library.js';
import {route} from '../extension/catalog.js';
import {queueItems,nameList,editList,moveItem,deleteList,mergeItems,playlists} from '../extension/library-lists.js';
import {uploads,collections,roomInfo} from '../extension/library-space.js';

function store(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const data = {getItem(key) { return this[key] ?? null; },setItem(key,value) { this[key] = value; }};
  Object.defineProperty(globalThis,'localStorage',{value:data,configurable:true});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis,'localStorage',previous);
    else delete globalThis.localStorage;
  });
  return data;
}
function api(t,respond) {
  t.mock.method(globalThis,'fetch',async (href,options) => {
    assert.equal(options.credentials,'include');
    assert.equal(options.method || 'GET','GET');
    const url = new URL(href);
    assert.equal(url.origin,'https://api.bilibili.com');
    return Response.json({code:0,data:respond(url.pathname,Object.fromEntries(url.searchParams))});
  });
}
const videos = Array.from({length:19},(_,i) => ({id:'av'+(19-i),p:2,title:'视频 '+i}));

test('legacy queue remains separate from named copies and the full-list play order',async t => {
  const data = store(t);
  const original = data.queue = JSON.stringify(videos);
  const id = nameList('收藏副本','',videos);
  assert.match(id,/^[a-f0-9]{12}$/);
  const list = await library(route('#queue?folder='+id+'&order=oldest&page=2'));
  assert.equal(list.first.id,'av1');
  assert.equal(list.items[0].id,'av17');
  assert.equal(list.items[0].p,2);
  editList(id,items => moveItem(items,'av18',-1));
  assert.equal(queueItems(id)[0].id,'av18');
  nameList('修改名称',id);
  assert.throws(()=>nameList('修改名称'));
  assert.equal(playlists().length,1);
  deleteList(id);
  assert.throws(()=>editList(id,()=>[]));
  assert.equal(data.queue,original);
});

test('explicit saves deduplicate without truncating or overwriting damaged storage',t => {
  const data = store(t);
  editList('',items => mergeItems(items,[videos[0],videos[0],{id:'bad'}]));
  assert.deepEqual(queueItems(''),[videos[0]]);
  const original = data.queue;
  assert.throws(()=>editList('',items => mergeItems(items,Array.from({length:301},(_,i)=>({id:'av'+i})))));
  assert.equal(data.queue,original);
  data.playlists = '{';
  assert.throws(()=>nameList('新清单'));
  assert.equal(data.playlists,'{');
});

test('old and dated video, audio and room records never trigger network requests',async t => {
  const data = store(t);
  const fetch = t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected request'));
  data.recent = JSON.stringify([videos[0]]);
  data.historyList = JSON.stringify([{...videos[1],at:100}]);
  data.liveHistory = JSON.stringify([{roomid:'72',at:123},{roomid:'unknown'}]);
  assert.equal((await library(route('#recent'))).first.id,'av19');
  assert.equal((await library(route('#recent?order=audio'))).first.at,100);
  assert.deepEqual((await library(route('#recent?order=live'))).items,[{roomid:'72',at:123}]);
  assert.equal(fetch.mock.callCount(),0);
});

test('both following tabs enforce the selected author and guard repeated cursors',async t => {
  const items = [1,2].map(mid => ({modules:{module_author:{mid,name:'UP'+mid},module_dynamic:{major:{archive:{bvid:'av'+mid}}}}}));
  api(t,(path,params) => {
    assert.equal(path,'/x/polymer/web-dynamic/v1/feed/all');
    assert.equal(params.host_mid,'2');
    return {items,has_more:true,offset:'x'};
  });
  const r = {mid:'2',offset:''};
  const first = await following(r);
  assert.deepEqual(first.items.map(v=>v.id),['av2']);
  assert.equal(first.authors.size,2);
  const mixed = await following({...r,order:'all',offset:first.offset});
  assert.deepEqual(mixed.items,[items[1]]);
  assert.equal(mixed.more,false);
});

test('UP search/sort, both public collection types, room validation',async t => {
  api(t,(path,params) => {
    if (path.endsWith('/arc/search')) {
      assert.equal(params.order,'click');
      assert.equal(params.keyword,'A&B');
      return {list:{vlist:[{bvid:'av1',length:'2:02'}]},page:{count:22}};
    }
    if (path.endsWith('/seasons_series_list')) return {items_lists:{season_list:[{meta:{season_id:11}}],series_list:[{meta:{series_id:8}}]}};
    if (path.endsWith('/seasons_archives_list')) assert.equal(params.season_id,'11');
    else assert.equal(params.series_id,'8');
    return {archives:[{bvid:'av1'}],page:{total:1}};
  });
  const r = {mid:'42',page:1};
  const posts = await uploads({...r,folder:'click',keyword:'A&B'});
  assert.equal(posts.items[0].duration,122);
  assert(posts.more);
  const lists = await collections(r);
  assert.deepEqual(lists.folders.map(v=>v.id),['season:11','series:8']);
  for (const folder of lists.folders) assert.equal((await collections({...r,folder:folder.id})).items[0].id,'av1');
  await assert.rejects(collections({...r,folder:'bad'}));
  assert.deepEqual(roomInfo({live_room:{roomid:71,liveStatus:1}}),{room:'71',online:true});
  assert(!roomInfo({roomid:'https://example.org/123'}));
});

test('watch later accepts full and paged responses; favorites use selected folder and order',async t => {
  const list = videos.map((v,i) => ({bvid:v.id,title:v.title,progress:i === 0 ? -1 : 15}));
  let paged = false;
  api(t,(path,params) => {
    if (path.endsWith('/toview/web')) return {count:19,list:paged ? list.slice(16) : list};
    if (path.endsWith('/nav')) return {isLogin:true,mid:3};
    if (path.endsWith('/list-all')) return {list:[{id:1},{id:2}]};
    assert.equal(params.media_id,'2');
    assert.equal(params.keyword,'a+b');
    assert.equal(params.order,'pubtime');
    return {medias:[{...list[1],type:2},{...list[0],type:12}]};
  });
  const first = await library(route('#later'));
  assert(first.items[0].complete);
  assert.equal(first.items[1].t,15);
  const second = await library(route('#later?page=2'));
  paged = true;
  assert.deepEqual((await library(route('#later?page=2'))).items,second.items);
  const favorite = await library(route('#fav?folder=2&keyword=a%2Bb&order=pubtime'));
  assert.deepEqual(favorite.items.map(v => v.id),['av18']);
});
