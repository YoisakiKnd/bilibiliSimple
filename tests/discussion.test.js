import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeSegment,loadSegment} from '../extension/dm-data.js';
import {siteLink,timestamps} from '../extension/timestamps.js';

test('protobuf: ignore unknown fields, preserve text, sort by absolute media time, skip scripted modes',()=>{
  function elem(mode,time) {
    const data = [8,...Array(9).fill(255),1,16,time,24,mode,40,255,1,58,3,60,98,62,65,...Array(8).fill(1)];
    return [10,data.length,...data];
  }
  const bytes = Uint8Array.from([16,0,...elem(1,35),...elem(7,7),...elem(8,5),...elem(9,3),...elem(4,0),29,0,0,0,0]);
  assert.deepEqual(decodeSegment(bytes),[
    {mode:4,time:0,color:'#0000ff',text:'<b>'},
    {mode:1,time:0.035,color:'#0000ff',text:'<b>'}
  ]);
  assert.deepEqual(decodeSegment(new Uint8Array()),[]);
  assert.deepEqual(decodeSegment(Uint8Array.from([...elem(1,20),16,1])),[]);
});

test('protobuf: reject truncated fields, unsupported wire types and excessive payloads',()=>{
  for (const bytes of [[10,2,1],[10,2,58,3],[10,128],[0],[15,2],[8,...Array(10).fill(255)]]) {
    assert.throws(()=>decodeSegment(Uint8Array.from(bytes)));
  }
  assert.throws(()=>decodeSegment(new Uint8Array(4194305)));
});

test('site access errors do not trigger alternate requests',async t=>{
  for (const response of [new Response(null,{status:412}),Response.json({code:-352})]) {
    const fetch = t.mock.method(globalThis,'fetch',async ()=>response);
    await assert.rejects(loadSegment(12,3,new AbortController().signal),/限制|受限/);
    assert.equal(fetch.mock.callCount(),1);
    fetch.mock.restore();
  }
});

test('internal links drop tracking and unrelated destinations, full-width times work',()=>{
  assert.equal(siteLink('BV0000000001'),'#watch?id=BV0000000001');
  assert.equal(siteLink('https://www.bilibili.com/video/av12/?p=3&t=95&spm=x#other'),'#watch?id=av12&p=3&t=95');
  assert.equal(siteLink('https://space.bilibili.com/123'),'#space?mid=123');
  assert.equal(siteLink('https://live.bilibili.com/123'),'#live?room=123');
  for (const url of ['javascript:alert(0)','https://www.bilibili.com.evil/video/av1','https://www.bilibili.com@evil/video/av1','https://www.bilibili.com/video/not-an-id/']) {
    assert.equal(siteLink(url),undefined);
  }
  assert.deepEqual(timestamps('跳转：1：02：03 3：30 0：60 00：70：23').map(t=>t.seconds),[3723,210]);
});
