// Fresh browser, synthetic silent media and credentials. Intercept EVERY
// website request (including /msg/send) and disable network DNS as a backstop.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const media = execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=teal:s=160x90:r=8','-f','lavfi','-i','anullsrc=r=24000:cl=mono',
  '-t','96','-c:v','libx264','-g','8','-bf','0','-c:a','aac','-movflags','frag_keyframe+empty_moov+default_base_moof','-f','mp4','pipe:1']);
const offsets = [];
for (let i=0;i<media.length;i+=media.readUInt32BE(i)) if (media.toString('ascii',i+4,i+8)==='moof') offsets.push(i);
const browser = await puppeteer.launch({executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  pipe:true,headless:true,enableExtensions:true,args:['--mute-audio','--window-size=1400,960','--host-resolver-rules=MAP * ~NOTFOUND']});
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/',import.meta.url)));
  const [p] = await browser.pages();
  await p.setViewport({width:1400,height:960});
  p.setDefaultTimeout(8000);
  const errors = [], reads = [], posts = [], mirrors = [];
  let tick = 0, play = 0, chat = 0;
  const csrf = 'f'.repeat(32);
  p.on('pageerror',e=>errors.push(e.message));
  await p.setRequestInterception(true);
  p.on('request',async req=>{
    const u = new URL(req.url());
    if (u.protocol === 'chrome-extension:') return req.continue();
    if (u.hostname === 'www.bilibili.com') return req.respond({contentType:'text/html',body:'<html></html>'});
    const q = u.searchParams, path = u.pathname;
    const json = (data,code=0)=>req.respond({contentType:'application/json',headers:{'access-control-allow-origin':'https://www.bilibili.com','access-control-allow-credentials':'true'},body:JSON.stringify({code,data,message:code?'暂不能发言':'OK'})});
    if (u.hostname === 'api.bilibili.com' && path.endsWith('/search/type')) {
      reads.push(q);
      if (q.get('keyword') === '演示') return json(null,-352);
      return json({result:[{roomid:1,title:'<em>音乐</em>',uname:'演示'}],numPages:2});
    }
    if (u.hostname === 'api.live.bilibili.com') {
      if (req.method() === 'POST') {
        posts.push({url:u.href,body:req.postData() || await req.fetchPostData()});
        if (posts.length === 3) return; // Simulated timeout: no response, never continued.
        return json(null,posts.length === 2 ? -1 : 0);
      }
      if (path.endsWith('/second/getList')) { reads.push(q); return json({list:[{roomid:2,title:'全部音乐'}],has_more:1}); }
      if (path.endsWith('/getList')) return json({room_list:[{module_info:{title:'音乐',link:'https://live.bilibili.com/p/eden/area-tags?parentAreaId=3'},list:[{roomid:1,title:'分区演示'}]}]});
      if (path.endsWith('/GetWebList')) return json({rooms:[{roomid:1,live_status:1,title:'开播'},{roomid:2,live_status:0,title:'休息'}],total:21});
      if (path.endsWith('/get_info')) return json({room_id:123,uid:45,title:'演示直播间',live_status:1});
      if (path.endsWith('/Master/info')) return json({info:{uname:'演示主播'},follower_num:200,room_news:{content:'公告测试'}});
      if (path.endsWith('/getDanmuInfo')) { chat++; return json({host_list:[{host:'fake.bilibili.com',wss_port:443}],token:'mock'}); }
      if (path.endsWith('/gethistory')) return json({room:[{nickname:'观众',text:'上一条'}]});
      if (path.endsWith('/getRoomPlayInfo')) {
        play++;
        tick = 0;
        const codec = {codec_name:'avc',current_qn:150,accept_qn:[150],base_url:'/live.m3u8',
          url_info:['a','b'].map(name=>({host:'https://'+name+'.bilivideo.com',extra:'?temporary=secret'}))};
        return json({live_status:1,playurl_info:{playurl:{stream:[{format:[{format_name:'fmp4',codec:[codec]}]}]}}});
      }
    }
    if (u.hostname.endsWith('.bilivideo.com')) {
      if (path.endsWith('.m3u8')) {
        mirrors.push(u.hostname);
        const seq = Math.min((tick++)*3,88);
        return req.respond({contentType:'application/vnd.apple.mpegurl',body:'#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:'+seq+'\n#EXT-X-MAP:URI="init.m4s"\n'+[0,1,2,3].map(i=>'#EXTINF:1\n'+(seq+i)+'.m4s').join('\n')});
      }
      const n = parseInt(path.slice(1));
      return req.respond({contentType:'video/mp4',body:Number.isFinite(n) ? media.subarray(offsets[n],offsets[n+1]) : media.subarray(0,offsets[0])});
    }
    return req.abort();
  });
  const base = 'chrome-extension://'+ext.id+'/app.html';
  await p.goto(base+'#settings');
  await p.waitForFunction(async()=> (await chrome.scripting.getRegisteredContentScripts()).length===3);
  await p.goto('https://www.bilibili.com/#live');
  const a = await p.waitForFrame(f=>f.url().startsWith(base));
  const click = async s=>{ await a.waitForSelector(s,{visible:true}); await a.click(s); };
  const has = (s,term,timeout=8000)=>a.waitForFunction((s,term)=>document.querySelector(s)?.innerText.includes(term),{timeout},s,term);
  const playing = ()=>a.waitForFunction(()=>{ const v = document.querySelector('video'); return v && !v.paused && v.readyState >= 2 && v.getVideoPlaybackQuality().totalVideoFrames > 4; });
  await a.waitForSelector('.live-card');
  await a.select('.sources select','0');
  await a.waitForSelector('.sources a[href*="area"]');
  // Exercise the directory independent of who owns the outer URL router.
  for (const params of [{order:'area',folder:'3',page:2},{keyword:'演示',page:1},{keyword:'音乐',page:1}]) {
    await a.evaluate(async r=>{
      const {directory} = await import('./live-directory.js');
      const main = document.querySelector('main');
      main.replaceChildren();
      await directory(main,r,new AbortController().signal,()=>{});
    },params);
    if (params.keyword === '演示') {
      await has('.live-grid','限制');
      await click('.sources button:last-child');
      await has('.live-card','分区演示');
    }
    await a.waitForSelector('.live-card');
  }
  assert.equal(reads[0].get('parent_area_id'),'3');
  assert.equal(reads[0].get('page'),'2');
  assert.equal(reads[1].get('search_type'),'live_room');
  assert.equal(reads.length,3);
  assert.equal(await a.$eval('.live-card h3',e=>e.textContent),'音乐');
  await click('.sources a[href*="following"]');
  await a.waitForSelector('.room-state');
  assert.equal(await a.$$eval('.live-card',els=>els.length),2);
  await a.select('.sources select','live');
  assert.equal(await a.$$eval('.live-card',els=>els.length),1);
  assert(await a.$('.pager .next'));
  assert.equal(play,0);
  await click('.live-card');
  await playing();
  await has('.live-profile','演示主播');
  assert.equal(chat,0);
  await a.$eval('video',v=>v.pause());
  await a.select('.live-line','b.bilivideo.com');
  await has('.live-notice','点击播放器继续');
  assert(await a.$eval('video',v=>v.paused));
  await a.$eval('video',v=>v.play());
  await playing();
  assert.equal(mirrors.at(-1),'b.bilivideo.com');
  assert.equal(await a.evaluate(()=>localStorage.liveLine),'b.bilivideo.com');
  assert.doesNotMatch(await a.evaluate(()=>JSON.stringify(localStorage)),/temporary|secret/);
  await a.evaluate(()=>window.dispatchEvent(new Event('offline')));
  await has('.live-notice','等待恢复');
  assert.equal(await a.$eval('video',v=>v.hasAttribute('src')),false);
  await a.evaluate(()=>window.dispatchEvent(new Event('online')));
  await playing();
  assert.equal(play,3);
  assert.equal(mirrors.at(-1),'b.bilivideo.com');
  await a.evaluate(async()=>{
    const {packet} = await import('./live-chat.js');
    localStorage.dmWords = '屏蔽';
    window.sockets = [];
    window.WebSocket = class {
      constructor() { sockets.push(this); queueMicrotask(()=>this.onopen?.()); }
      send() { this.onmessage?.({data:packet(8,'{"code":0}').buffer}); }
      message(text) { this.onmessage?.({data:packet(5,JSON.stringify({cmd:'DANMU_MSG',info:[null,text,[1,'观众']]})).buffer}); }
      close() { this.closed = true; }
    };
  });
  await click('.chat-toggle');
  await has('.live-chat-head','实时弹幕');
  await click('.live-overlay-toggle');
  await a.evaluate(()=>{ sockets[0].message('屏蔽'); sockets[0].message('<b>你好</b>'); });
  await has('.live-chat','你好');
  await a.waitForSelector('.live-dm span');
  assert.equal(await a.$$eval('.live-chat p',els=>els.length),1);
  assert.equal(await a.$('.live-dm b'),null);
  assert.equal(chat,1);
  await click('.live-chat-head button');
  await has('.live-chat','上一条');
  assert.doesNotMatch(await a.$eval('.live-dm',e=>e.innerText),/上一条/);
  const input = '.live-compose input', send = '.live-compose .accent';
  await a.type(input,'取消');
  await click('.live-compose button:not(.accent)');
  assert.equal(await a.$eval(input,e=>e.value),'');
  await a.type(input,'test');
  await click(send);
  await has('.live-compose','登录');
  assert.equal(posts.length,0);
  await p.evaluate(value=>{document.cookie='bili_jct='+value+'; path=/; Secure';},csrf);
  await click(send);
  await has('.live-compose','已提交');
  assert.equal(posts[0].url,'https://api.live.bilibili.com/msg/send');
  assert.match(posts[0].body,/name="roomid"\r\n\r\n123/);
  assert(posts[0].body.includes(csrf));
  await a.type(input,'draft');
  await click(send);
  await has('.live-compose','暂不能发言');
  assert.equal(await a.$eval(input,e=>e.value),'draft');
  await click(send);
  await has('.live-compose','避免重复发送',15000);
  assert.equal(posts.length,3);
  assert.equal(await a.$eval(input,e=>e.value),'draft');
  assert.equal(play,3);
  const buffer = await a.$eval('video',v=>[v.buffered.start(0),v.buffered.end(v.buffered.length-1)]);
  assert(buffer[0]>0 && buffer[1]-buffer[0]<32,'evict old live buffers');
  await click('.chat-toggle');
  assert.equal(await a.evaluate(()=>!!sockets[0].closed),false);
  await click('.live-overlay-toggle');
  assert.equal(await a.evaluate(()=>sockets[0].closed),true);
  await click('nav a[href$="#live"]');
  await click('.sources a[href*="history"]');
  await a.waitForSelector('.live-card');
  assert.equal(await a.$$eval('.live-card',els=>els.length),1);
  const requests = mirrors.length;
  await wait(1000);
  assert.equal(mirrors.length,requests);
  await click('.sources button');
  await click('.sources .actions button:last-child');
  await has('.live-grid','已清空');
  await a.evaluate(()=>{ localStorage.privateMode='on'; });
  await a.type('.room-entry input','1');
  await click('.room-entry button');
  await playing();
  assert.equal(await a.evaluate(()=>localStorage.getItem('liveHistory')),null);
  assert.equal(posts.length,3);
  assert.deepEqual(errors,[]);
  console.log('PASS: live areas/search, follows, profile, remembered mirror, network recovery, buffer eviction, shared overlay, history and isolated manual sends');
} finally { await browser.close(); }
