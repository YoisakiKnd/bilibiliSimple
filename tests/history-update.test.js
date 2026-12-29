import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cloudVideo, library} from '../extension/library.js';
import {link, publicUrl, route} from '../extension/catalog.js';
import {newer, latestRelease, releases} from '../extension/updates.js';

const bvid = 'BV1qW4y1a7fU';
const row = {title:'视频',author_name:'UP', duration:120, progress:15,
  history:{business:'archive',bvid,page:2}};

test('only normal cloud videos resume, including part and completed state', () => {
  assert.equal(cloudVideo({...row,history:{business:'live',bvid}}),null);
  assert.equal(cloudVideo({history:{business:'archive',bvid:'bad'}}),null);
  const v = cloudVideo(row);
  assert.deepEqual([v.p,v.t,v.id,v.complete],[2,15,bvid,false]);
  for (const progress of [-1,120,121]) {
    const finished = cloudVideo({...row,progress});
    assert(finished.complete);
    assert.equal(finished.t,0);
  }
  const watch = route(link('watch',{id:bvid,p:2,t:0,resume:'cloud'}));
  assert(watch.fromCloud);
  assert.equal(publicUrl(watch),'https://www.bilibili.com/video/'+bvid+'/?p=2');
});

test('cloud cursor is read-only, does not repeat or appear in the public URL',async t => {
  let requests=0;
  t.mock.method(globalThis,'fetch',async (url,options) => {
    requests++;
    const u = new URL(url);
    assert.equal(options.method || 'GET','GET');
    assert.equal(options.credentials,'include');
    assert.equal(u.pathname,'/x/web-interface/history/cursor');
    if (requests > 1) {
      assert.equal(u.searchParams.get('max'),'99');
      assert.equal(u.searchParams.get('view_at'),'1700000000');
    }
    return Response.json({code:0,data:{list:[row],cursor:{max:99,view_at:1700000000}}});
  });
  const data = await library(route('#recent?order=cloud'));
  assert(data.more);
  const next = route(link('recent',{page:2,order:'cloud',offset:data.offset}));
  assert(!publicUrl(next).includes('1700000000'));
  assert.equal((await library(next)).more,false);
  await assert.rejects(library({...next,offset:'bad'}));
  assert.equal(requests,2);
});

test('updates compare numeric components, never offer downgrades or arbitrary URLs',async t => {
  assert(newer('0.10.1','0.9.9'));
  for (const tag of ['0.5.0','0.6.0','0.7.0-beta','../1.0.0','1.01.0','1.65536.0']) assert(!newer(tag,'0.6.0'));
  const name = 'Bilibili-Simple-0.7.0.zip';
  const asset = {name,state:'uploaded',browser_download_url:releases+'/download/v0.7.0/'+name};
  t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    return Response.json({tag_name:'v0.7.0',assets:[asset]});
  });
  assert.equal((await latestRelease()).value,'0.7.0');
  asset.browser_download_url='https://example.org/'+name;
  await assert.rejects(latestRelease());
});
