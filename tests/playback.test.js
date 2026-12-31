import assert from 'node:assert/strict';
import test from 'node:test';
import {choose,renditions,sources} from '../extension/dash.js';
import {segments} from '../extension/dash-mse.js';

const url = 'https://cdn.bilivideo.cn/a.m4s?sig=test';
const base = {id:64,codecs:'avc1.64001F',baseUrl:url,SegmentBase:{Initialization:'0-55',indexRange:'56-144'}};
const audio = {id:30280,base_url:url,codecs:'mp4a.40.2',bandwidth:192000,
  segment_base:{initialization:'0-56',index_range:'57-189'}};

test('DASH/MP4 mirrors are HTTPS, deduplicated, credential-free and limited to media origins',()=>{
  assert.deepEqual(sources({url:'http://cdn.bilivideo.cn/a.m4s?sig=test',backup_url:[url,
    'https://fakebilivideo.cn/a','https://cdn.bilivideo.com.evil.invalid/a','https://name@cdn.bilivideo.com/a',
    'https://cdn.bilivideo.cn:9090/a','blob:'+url,'//cdn.bilivideo.com/a','https://cdn.bilivideo.net/b']}),
  [url,'https://cdn.bilivideo.net/b']);
});

test('prefer conventional mirrors, retain HTTPS MCDN and restrict partner hosts to native MP4',()=>{
  const mcdn = 'https://xy61x164x142x107xy.mcdn.bilivideo.cn:8082/v?sign=test';
  const partner = 'https://upos-lcdn-cqgl01.solseed.cn/v';
  const edge = 'https://b-baaa4h930.edge.mountaintoys.cn:4483/v';
  const backups = [mcdn.replace('8082','4483'),mcdn,url];
  assert.deepEqual(sources({baseUrl:mcdn,backupUrl:backups}),[url,mcdn,backups[0]]);
  for (const address of [partner,edge,edge.replace('4483','8082')]) {
    assert.deepEqual(sources({baseUrl:address}),[]);
    assert.deepEqual(sources({url:address},'mp4'),[address]);
  }
  assert.deepEqual(sources({url:edge,backup_url:[partner,mcdn,url]},'mp4'),[url,edge,partner]);
});

test('reject non-HTTPS partner URLs, lookalikes, private addresses, credentials and unexpected ports',()=>{
  for (const address of ['http://a.mcdn.bilivideo.cn:8082','http://upos-lcdn-cqgl01.solseed.cn',
    'http://abc.edge.mountaintoys.cn:4483','https://a.mcdn.bilivideo.cn:8080','https://cdn.bilivideo.cn:8082',
    'https://upos-lcdn-cqgl01.solseed.cn:8082','https://abc.edge.mountaintoys.cn:9999',
    'https://abc.edge.mountaintoys.cn','https://edge.mountaintoys.cn:8082','https://unrelated.solseed.cn',
    'https://upos-lcdn-cqgl01.solseed.cn.invalid','https://a.mcdn.bilivideo.cn.invalid:8082',
    'https://a@abc.edge.mountaintoys.cn:4483','https://u:p@a.mcdn.bilivideo.cn:8082',
    'https://a.mcdn.bilivideo.cn:8082@localhost','https://127.0.0.1','https://[::1]','https://192.168.1.9']) {
    assert.deepEqual(sources({url:address+'/v'},'mp4'),[],address);
  }
});

test('select only supported returned streams; never infer paid quality or an audio-only video',async()=>{
  const rows = {video:[base,{...base,id:120,baseUrl:'https://example.org/foo'},
    {...base,id:112,codecs:'hev1.1.6.L120.90'},{...base,id:80,SegmentBase:{Initialization:'0-1',indexRange:'2-999999999'}},
    {...base,id:32,codecs:'av01.0.08M.08'}],audio:[audio,{...audio,codecs:'ec-3'}]};
  const available = renditions(rows,type=>!type.includes('hev1'));
  assert.deepEqual(available.video.map(t=>t.id),[64,32]);
  assert.equal(available.audio.length,1);
  assert.equal((await choose(available,80))[0].id,64);
  assert.equal((await choose(available,16))[0].id,32);
  assert.equal(await choose({video:[],audio:[audio]},64),null);
  assert.equal(await choose({video:[base],audio:[]},64),null);
});

test('automatic codec selection prefers smooth power-efficient decoding and falls back to AVC; audio choices are independent',async()=>{
  const tracks = renditions({video:[{...base,codecs:'av01.0.08M.08'},base],
    audio:[{...audio,id:30216,bandwidth:64000},audio]},()=>true);
  const capabilities = {decodingInfo:async ({video})=>({supported:true,smooth:true,powerEfficient:video.contentType.includes('av01')})};
  const auto = await choose(tracks,64,'auto','auto',capabilities);
  assert.deepEqual([auto[0].family,auto[1].id],['av1',30280]);
  const manual = await choose(tracks,64,'30216','avc',capabilities);
  assert.deepEqual([manual[0].family,manual[1].id],['avc',30216]);
  assert.equal((await choose(tracks,64,'auto','auto',null))[0].family,'avc');
});

function index(version) {
  const start = 10, size = version ? 64 : 56;
  const b = new DataView(new ArrayBuffer(start+size),start);
  b.setUint32(0,size);
  b.setUint32(4,0x73696478);
  b.setUint8(8,version);
  b.setUint32(16,1000);
  if (version) { b.setBigUint64(20,500n); b.setBigUint64(28,2n**32n); }
  else { b.setUint32(20,500); b.setUint32(24,10); }
  b.setUint16(size-26,2);
  b.setUint32(size-24,120);
  b.setUint32(size-20,2500);
  b.setUint32(size-12,90);
  b.setUint32(size-8,1250);
  return b;
}

test('SIDX v0/v1: offsets are relative to box end, timestamps use the track timescale',()=>{
  for (const v of [0,1]) {
    const start = v ? 74+2**32 : 76;
    assert.deepEqual(segments(index(v).buffer,10),[
      {from:0.5,to:3,start,end:start+119},{from:3,to:4.25,start:start+120,end:start+209}
    ]);
  }
});

test('malformed, nested, oversized or unsafe SIDX entries are rejected before media requests',()=>{
  for (const [offset,value] of [[0,65],[4,0],[8,2<<24],[16,0],[20,2**31],[36,0],[40,0x80000001],[40,250000000],[56,0]]) {
    const b = index(1);
    b.setUint32(offset,value);
    assert.throws(()=>segments(b.buffer,10));
  }
  assert.throws(()=>segments(index(1).buffer.slice(0,55),10));
});
