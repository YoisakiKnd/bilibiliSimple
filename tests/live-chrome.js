// Fully offline: mux a synthetic fMP4 stream and exercise the real MSE decoder.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {deflateSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
const media = execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=teal:s=160x90:r=8','-f','lavfi','-i','anullsrc=r=24000:cl=mono',
  '-t','25','-c:v','libx264','-g','8','-bf','0','-c:a','aac','-movflags','frag_keyframe+empty_moov+default_base_moof','-f','mp4','pipe:1']);
const offsets = [];
for (let i=0;i<media.length;i+=media.readUInt32BE(i)) {
  if (media.toString('ascii',i+4,i+8)==='moof') offsets.push(i);
}
assert(offsets.length>=20);
const browser = await puppeteer.launch({executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  pipe:true,headless:true,enableExtensions:true,args:['--mute-audio','--window-size=1380,900']});
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/',import.meta.url)));
  const [p] = await browser.pages();
  await p.setViewport({width:1380,height:900});
  p.setDefaultTimeout(7500);
  const errors = [], qualities = [], seen = [];
  let chat = 0, fail = 0, requests = 0, tick = 0;
  p.on('pageerror',e=>errors.push(e.message));
  await p.setRequestInterception(true);
  p.on('request',req=>{
    const u = new URL(req.url());
    if (u.protocol==='chrome-extension:') return req.continue();
    if (u.hostname==='www.bilibili.com') return req.respond({contentType:'text/html',body:'<html></html>'});
    const q = u.searchParams;
    const json = (data,code=0)=>req.respond({contentType:'application/json',headers:{'access-control-allow-origin':'https://www.bilibili.com','access-control-allow-credentials':'true'},body:JSON.stringify({code,data})});
    if (u.hostname==='api.live.bilibili.com') {
      if (u.pathname.endsWith('/getList')) return json({recommend_room_list:Array.from({length:24},(_,i)=>({roomid:i+1,title:'Room '+(i+1)}))});
      if (u.pathname.endsWith('/get_info')) return json({room_id:Number(q.get('room_id')),title:'Test',live_status:q.get('room_id')==='2'?0:1});
      if (u.pathname.endsWith('/getDanmuInfo')) { chat++; return json(null,-352); }
      if (u.pathname.endsWith('/gethistory')) return json({room:[{nickname:'测试',text:'<b>Hello</b>'}]});
      if (u.pathname.endsWith('/getRoomPlayInfo')) {
        const level = Number(q.get('qn'));
        qualities.push(level);
        tick = 0;
        const codec = {codec_name:'avc',current_qn:level,accept_qn:[80,150],base_url:'/index.m3u8',
          url_info:[{host:'https://bad.bilivideo.com'},{host:'https://ok.bilivideo.com'}]};
        return json({live_status:1,playurl_info:{playurl:{stream:[{format:[{format_name:'fmp4',codec:[codec]}]}]}}});
      }
    }
    if (u.hostname.endsWith('.bilivideo.com')) {
      requests++;
      if (u.hostname.startsWith('bad.')) { fail++; return req.respond({status:503,body:'offline'}); }
      if (u.pathname.endsWith('.m3u8')) {
        const seq = Math.min(tick++,17);
        return req.respond({contentType:'application/vnd.apple.mpegurl',body:'#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:'+seq+'\n#EXT-X-MAP:URI="init.m4s"\n'+[0,1,2,3].map(i=>'#EXTINF:1\n'+(seq+i)+'.m4s').join('\n')});
      }
      const n = parseInt(u.pathname.slice(1));
      const body = Number.isFinite(n) ? media.subarray(offsets[n],offsets[n+1]) : media.subarray(0,offsets[0]);
      seen.push(u.pathname);
      return req.respond({contentType:'video/mp4',body});
    }
    return req.abort();
  });
  const base = 'chrome-extension://'+ext.id+'/app.html';
  await p.goto(base+'#settings');
  await p.waitForFunction(async()=> (await chrome.scripting.getRegisteredContentScripts()).length===3);
  await p.goto('https://www.bilibili.com/#live');
  const a = await p.waitForFrame(f=>f.url().startsWith(base));
  const click = async s=>{ await a.waitForSelector(s,{visible:true});await a.click(s); };
  const playing = ()=>a.waitForFunction(()=>{const v=document.querySelector('video');return v && !v.paused && v.getVideoPlaybackQuality().totalVideoFrames > 4;});
  await a.waitForSelector('.live-card');
  assert.equal(await a.$$eval('.live-card',els=>els.length),20);
  assert.equal(requests,0);
  await click('.live-card:nth-child(2)');
  await a.waitForFunction(()=>document.querySelector('main')?.innerText.includes('暂未开播'));
  assert.equal(qualities.length,0);
  await click('nav a[href$="#live"]');
  await a.waitForSelector('.room-entry input');
  await a.type('.room-entry input','https://live.bilibili.com/1?test');
  await click('.room-entry button');
  await playing();
  assert.equal(fail,1);
  assert.equal(chat,0);
  await wait(1300);
  assert.equal(seen.length,new Set(seen).size,'playlist refresh must not redownload segments');
  await a.$eval('video',v=>v.pause());
  await wait(1100);
  const paused = requests;
  await wait(1100);
  assert.equal(requests,paused);
  await a.$eval('video',v=>v.play());
  await playing();
  await a.select('.live-quality','80');
  await playing();
  assert.deepEqual(qualities,[150,80]);
  await click('.reconnect');
  await playing();
  assert.equal(qualities.at(-1),80);
  await click('.chat-toggle');
  await a.waitForSelector('.live-chat p');
  assert.equal(await a.$('.live-chat b'),null);
  const data = await a.evaluate(async()=>{
    const {packet}=await import('./live-chat.js');
    return Array.from(packet(5,JSON.stringify({cmd:'DANMU_MSG',info:[null,'Hello',[0,'Test']]})));
  });
  const compressed = deflateSync(Buffer.from([...data,...data]));
  const messages = await a.evaluate(async bytes=>{
    const {packets,packet}=await import('./live-chat.js');
    const frame = new Uint8Array(bytes.length+16);
    frame.set(packet(5));
    const view = new DataView(frame.buffer);
    view.setUint32(0,frame.length);
    view.setUint16(6,2);
    frame.set(bytes,16);
    const result=[];
    await packets(frame.buffer,item=>result.push(item));
    return result;
  },Array.from(compressed));
  assert.deepEqual(messages,Array(2).fill({nickname:'Test',text:'Hello'}));
  await click('.pin-room');
  await click('nav a[href$="#live"]');
  await click('.sources a[href*="saved"]');
  await a.waitForSelector('.live-card');
  assert.equal(await a.$$eval('.live-card',els=>els.length),1);
  const final = requests;
  await wait(1400);
  assert.equal(requests,final);
  assert.deepEqual(errors,[]);
  console.log('PASS: live browsing, offline rooms, MSE decode, backup CDN, pause, quality, reconnect, chat fallback, saved rooms and cleanup');
} finally {await browser.close();}
