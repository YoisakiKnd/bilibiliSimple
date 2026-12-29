import assert from 'node:assert/strict';
import test from 'node:test';
import {cover, filterVideos, link, original, playable, publicUrl, route} from '../extension/catalog.js';
import {library} from '../extension/library.js';

const id = 'BV1qW4y1a7fU';
test('shareable URLs omit tracking, queue state and unnecessary defaults', () => {
  const base = 'https://www.bilibili.com/video/' + id + '/';
  const r = route('#' + base + '?p=1&t=0&spm_id_from=feed');
  assert.equal(publicUrl({...r, list:'oldest'}), base);
  assert.equal(publicUrl({...r,p:2,t:36.5}), base + '?p=2&t=36');
  assert.equal(publicUrl({...r,p:2,t:36.5},true), base + '?p=2#listen');
  assert.equal(publicUrl(route('#home?page=1')), 'https://www.bilibili.com/');
  assert.equal(publicUrl(route('#queue?order=oldest')), 'https://www.bilibili.com/#queue?order=oldest');
  const q = route(link('search',{keyword:'中文 A+B & C',order:'click',page:2}));
  assert.equal(new URL(publicUrl(q)).origin, 'https://search.bilibili.com');
  assert.deepEqual(route('#' + publicUrl(q)), q);
});
test('external and internal routes keep search, episode and timestamp', () => {
  assert.equal(route('#https://www.bilibili.com/').name,'home');
  const video = route('#https://www.bilibili.com/video/'+id+'/?p=2&t=55.5');
  assert.deepEqual(video, {name:'watch',id,p:2,t:55.5});
  assert.equal(original(video),'https://www.bilibili.com/video/'+id+'/?p=2&t=55&bs_original=1');
  const keyword = '中文 & A+B';
  assert.equal(route(link('search',{keyword})).keyword, keyword);
  assert.equal(route('#https://search.bilibili.com/all?keyword=abc&page=2').page,2);
  assert.throws(() => route('#watch?id=bad'));
});

test('creator pages, user search and duration filters round trip through the public URL', () => {
  for (const hash of ['#space?mid=42&order=all','#search?keyword=中文&type=bili_user','#search?keyword=abc&duration=3&order=click']) {
    const r = route(hash);
    const url = new URL(publicUrl(r));
    assert.deepEqual(route(url.hash || '#'+url.href),r);
  }
  assert.throws(()=>route('#space?mid=bad'));
  assert.equal(route('#search?duration=55').duration,'');
});

test('strip search markup and reject promotions, non-video cards and foreign thumbnails', () => {
  const item = {title:'<em class="keyword">Python</em> 入门',duration:'1:04:30',author:'示例',bvid:id};
  const list = playable([item,{...item,goto:'live'},{...item,ad_info:{}}]);
  assert.equal(list.length,1);
  assert.equal(list[0].duration,3870);
  assert.equal(list[0].title,'Python 入门');
  assert.equal(filterVideos(list,['python']).length,0);
  assert.equal(filterVideos(list,['示例']).length,0);
  assert.equal(cover('https://i0.hdslb.com.example.org/a.png'),'');
  assert.equal(cover('//i0.hdslb.com/a.png'),'https://i0.hdslb.com/a.png@480w_270h_1c.webp');
});

test('library normalizes read-only account lists without requiring a real account',async t => {
  const item = {bvid:id,title:'示例',duration:62};
  const responses = {
    '/x/web-interface/nav':{isLogin:true,mid:123},
    '/x/v3/fav/folder/created/list-all':{list:[{id:11,title:'收藏夹'}]},
    '/x/v3/fav/resource/list':{medias:[item]},
    '/x/v2/history/toview/web':{list:[item],count:1},
    '/x/polymer/web-dynamic/v1/feed/all':{items:[{modules:{module_dynamic:{major:{archive:item}}}}]}
  };
  t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.equal(options.credentials,'include');
    return Response.json({code:0,data:responses[new URL(url).pathname]});
  });
  for (const name of ['fav','later','following']) {
    const data = await library(route('#'+name));
    assert.equal(data.items[0].id,id);
  }
});
