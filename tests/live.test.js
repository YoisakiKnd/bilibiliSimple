import test from 'node:test';
import assert from 'node:assert/strict';
import {liveRoom,link,route,publicUrl,original} from '../extension/catalog.js';
import {renditions,playlist,mediaURL} from '../extension/live-stream.js';

test('live routing keeps a public room ID, not tracking or playback query parameters',()=>{
  assert.equal(liveRoom('https://live.bilibili.com/blanc/123?spm_id_from=test'),'123');
  for (const bad of ['https://live.bilibili.com.invalid/123','0','123/abc','12e3','../9']) assert.equal(liveRoom(bad),'');
  const r = route(link('live',{room:123}));
  assert.equal(publicUrl(r),'https://www.bilibili.com/#live?room=123');
  assert.equal(original(r),'https://live.bilibili.com/123');
});
test('only usable AVC fMP4 mirrors, no locked or offline playback',()=>{
  const codec = {codec_name:'avc',current_qn:150,accept_qn:[150,80],base_url:'/live/index.m3u8?',
    url_info:[{host:'https://v.bilivideo.com',extra:'x=1'},{host:'https://untrusted.example'}]};
  const data = {live_status:1,playurl_info:{playurl:{stream:[{format:[{format_name:'fmp4',codec:[codec,{...codec,codec_name:'hevc'}]}]}]}}};
  assert.deepEqual(renditions(data).sources,['https://v.bilivideo.com/live/index.m3u8?x=1']);
  assert.equal(renditions(data).levels.size,2);
  for (const flags of [{live_status:0},{is_locked:true},{encrypted:true,pwd_verified:false}]) assert.equal(renditions({...data,...flags}),null);
});
test('bounded HLS subset tracks keyframes, sequences, discontinuities and rejects foreign URLs',()=>{
  const base = 'https://cdn.bilivideo.com/a/index.m3u8?abc';
  const raw = '#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:88\n#EXT-X-TARGETDURATION:1\n#EXT-X-MAP:URI="h1.m4s"\n#EXT-BILI-AUX:abc|N|1\n#EXTINF:1\n88.m4s\n#EXT-X-DISCONTINUITY\n#EXT-BILI-AUX:abc|K|1\n89.m4s';
  const {items,target} = playlist(raw,base);
  assert.equal(target,1);
  assert.deepEqual(items.map(p=>[p.seq,p.key,p.cut]),[[88,false,false],[89,true,true]]);
  assert.equal(items[1].url,'https://cdn.bilivideo.com/a/89.m4s');
  assert.throws(()=>playlist(raw.replace('88.m4s','https://other.example/s'),base));
  assert.throws(()=>playlist('#EXT-X-KEY:METHOD=AES-128\n'+raw,base));
  for (const bad of ['data:text/plain,foo','https://v.bilivideo.com.evil.net','https://a@v.bilivideo.com/a','https://v.bilivideo.com:8000/a']) assert.throws(()=>mediaURL(bad));
});
