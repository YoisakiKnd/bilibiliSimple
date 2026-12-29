import assert from 'node:assert/strict';
import test from 'node:test';
import {browse, link, normalize, original, publicUrl, route} from '../extension/catalog.js';

function fixture(i) {
  return {bvid:'BV'+String(i).padStart(10,'0'),id:i,title:'标题'+i,pubdate:i,
    duration:'01:23',stat:{view:100-i,danmaku:i}};
}

test('channel, rank, video search, creator and live filters round trip without playback or tracking state',()=>{
  for (const hash of ['#home?rid=4&order=dm&page=3','#hot?order=rank&rid=3&page=2','#hot?order=rank&type=origin',
    '#search?keyword=A%2BB&duration=1&order=pubdate&tid=188&page=2','#live?order=area&folder=3&page=2',
    '#live?order=following&page=2','#live?keyword=游戏%2B直播&page=3','#following?mid=99&order=all',
    '#space?mid=42&keyword=cat&order=uploads&folder=click']) {
    const r = route(hash);
    const url = new URL(publicUrl(r));
    assert.deepEqual(route(url.hash || '#'+url.href),r);
  }
  assert.equal(publicUrl(route('#live?room=123&keyword=x&order=area&folder=1&page=2')),'https://www.bilibili.com/#live?room=123');
  assert.equal(route('#live?order=area&folder=-1').folder,'');
  assert.equal(route('#home?rid=bad').rid,'');
  assert.equal(route('#search?type=bili_user&tid=4&duration=2').tid,'');
  assert.equal(route('#following?mid=not-a-number').mid,'');
  const url = new URL(original(route('#search?keyword=x&tid=4&duration=1&order=dm')));
  assert.equal(url.searchParams.get('tids_1'),'4');
  assert.equal(url.searchParams.get('bs_original'),'1');
});

test('named local lists stay private and explicit zero differs from an unspecified seek',()=>{
  for (const list of ['newest:batch','oldest:abcdef123456','newest','oldest']) {
    const r = route(link('watch',{id:fixture(3).bvid,list,t:0}));
    assert.equal(r.list,list);
    assert(r.explicitTime);
    assert(!publicUrl(r).includes('list'));
  }
  const bad = route(link('watch',{id:fixture(3).bvid,list:'oldest:../../'}));
  assert.equal(bad.list,'');
  assert(!bad.explicitTime);
});

test('normalize statistics from search, account and home without fetching per-card data',()=>{
  const v = normalize({...fixture(4),stat:null,play:203,video_review:12});
  assert.deepEqual([v.aid,v.duration,v.views,v.danmaku],[4,83,203,12]);
  assert.equal(normalize({cnt_info:{danmaku:77}}).danmaku,77);
  assert.equal(normalize(fixture(1)).danmaku,1);
});

test('rank samples are paged and locally sortable without modifying the ranked order',async t=>{
  const urls = [];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    urls.push(new URL(url));
    assert.equal(options.credentials,'include');
    return Response.json({code:0,data:{list:Array.from({length:23},(_,i)=>fixture(i+1))}});
  });
  const first = await browse(route('#home?rid=4'));
  assert.equal(first.items.length,20);
  assert(first.more);
  assert.equal(first.items[0].aid,23);
  const views = await browse(route('#home?rid=4&order=click'));
  assert.equal(views.items[0].aid,1);
  const rank = await browse(route('#hot?rid=4&order=rank&page=2'));
  assert.deepEqual(rank.items.map(x=>x.rank),[21,22,23]);
  assert.equal(rank.items[0].aid,21);
  assert(!rank.more);
  assert.equal(urls.length,1);
  assert.equal(urls[0].searchParams.get('rid'),'4');
  await browse(route('#hot?order=rank&type=rookie'));
  assert.equal(urls[1].searchParams.get('type'),'rookie');
});

test('search filters reach the API, and a denied page is not auto-retried',async t=>{
  let requests = 0;
  t.mock.method(globalThis,'fetch',async url=>{
    requests++;
    const query = new URL(url).searchParams;
    assert.deepEqual(Object.fromEntries(query),{search_type:'video',keyword:'知识',page:'2',order:'dm',duration:'2',tids:'36'});
    return Response.json({code:-352});
  });
  await assert.rejects(browse(route('#search?keyword=知识&order=dm&duration=2&tid=36&page=2')),/限制/);
  assert.equal(requests,1);
});
