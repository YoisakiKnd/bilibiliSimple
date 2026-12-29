import assert from 'node:assert/strict';
import test from 'node:test';
import {listenInfo, audioTracks, listenTracks, step, Shuffle} from '../extension/listen.js';
import {queueSnapshot, neighbors} from '../extension/queue.js';

const host = 'https://cdn.bilivideo.com/';
const id = 'BV0000000001';
const second = 'BV0000000002';

test('audio quality groups independent AAC mirrors, never video, muxed or foreign URLs', async t => {
  const dash = {video:[{baseUrl:host+'video'}], audio:[
    {baseUrl:host+'low',id:30216,bandwidth:64000,codecs:'mp4a.40.2'},
    {base_url:host+'high',id:30280,bandwidth:192000,backup_url:[host+'high','bad','http://cdn.bilivideo.cn/backup']},
    {baseUrl:host+'video',mimeType:'video/mp4'}, {baseUrl:host+'avc',codecs:'avc1.4D401F'},
    {baseUrl:'https://cdn.bilivideo.com.example.org/unsafe'}, {baseUrl:'ftp://cdn.bilivideo.com/unsafe'}
  ]};
  assert.deepEqual(audioTracks(dash),[
    {id:'30280',label:'192 kbps',bandwidth:192000,urls:[host+'high','https://cdn.bilivideo.cn/backup']},
    {id:'30216',label:'64 kbps',bandwidth:64000,urls:[host+'low']}
  ]);
  t.mock.method(globalThis,'fetch',async () => Response.json({code:0,data:{durl:[{url:host+'mp4'}]}}));
  await assert.rejects(listenTracks(id,11),/独立音轨/);
});

test('one view request supplies the current collection without preloading its episodes',async t => {
  const episodes = [{bvid:id},{arc:{bvid:second,title:'next'}},{bvid:second},{bvid:'invalid'}];
  const request = t.mock.method(globalThis,'fetch',async () => Response.json({code:0,data:{
    bvid:id, pages:[{cid:1,part:'chapter'}], ugc_season:{title:'book',sections:[{episodes}]}
  }}));
  const data = await listenInfo('av1');
  assert.deepEqual(data.episodes,[{id:'av1',title:id},{id:second,title:'next'}]);
  assert.equal(request.mock.callCount(),1);
  assert.equal(data.id,id);
});

test('legacy, named and per-tab queues are isolated, ordered and safe on removal', () => {
  const items = [{id:second},{id,p:3}];
  const list = 'bad012345678';
  globalThis.localStorage = {queue:JSON.stringify(items),playlists:JSON.stringify([{id:list,name:'Books',items}])};
  globalThis.sessionStorage = {batch:JSON.stringify([{id}])};
  try {
    assert.deepEqual(queueSnapshot('newest').items,items);
    assert.deepEqual(queueSnapshot('oldest:'+list).items,items.toReversed());
    assert.equal(neighbors(items,id,'oldest:'+list).next.id,second);
    assert.deepEqual(queueSnapshot('newest:batch').items,[{id}]);
    assert.equal(queueSnapshot('newest:historyList'),null);
    localStorage.playlists = '[]';
    assert.equal(queueSnapshot('oldest:'+list),null);
    localStorage.queue = 'broken';
    assert.equal(queueSnapshot('oldest'),null);
  } finally { delete globalThis.localStorage; delete globalThis.sessionStorage; }
});

test('sequence finishes parts before advancing and only wraps in repeat mode', () => {
  const items = [{id},{id:second,p:3}];
  assert.deepEqual(step({id,p:1},2,items,1,'next'),{id,p:2});
  assert.deepEqual(step({id,p:2},2,items,1,'next'),{id:second,p:3});
  assert.equal(step({id:second,p:3},3,items,1,'next'),undefined);
  assert.deepEqual(step({id:second,p:3},3,items,1,'repeat'),{id,p:1});
  assert.deepEqual(step({id,p:1},5,[],-1,'repeat'),{id,p:5});
  assert.equal(step({id,p:1},2,[{id:second}],1,'repeat'),undefined);
});

test('shuffle avoids repeats, goes back and skips removed items', () => {
  for (const items of [[],[{id},{id:second},{id:'av3'}]]) {
    const shuffle = new Shuffle();
    const start = {id,p:1};
    const next = (v,dir=1) => step(v,items.length ? 1 : 3,items,dir,'shuffle',shuffle);
    const a = next(start), b = next(a);
    assert.notDeepEqual(a,start);
    assert.notDeepEqual(b,start);
    assert.notDeepEqual(a,b);
    assert.deepEqual(next(b,-1),a);
    assert.deepEqual(next(a),b);
    if (items.length) {
      items.splice(items.findIndex(v => v.id === a.id),1);
      assert.deepEqual(next(b,-1),start);
    }
  }
});
