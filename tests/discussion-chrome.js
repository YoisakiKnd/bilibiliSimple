// Isolated extension profile. All network and account submissions are mocked.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import puppeteer from 'puppeteer-core';

function element(progress,mode,label) {
  const text = Buffer.from(label);
  const time = [];
  while (progress >= 128) {
    time.push((progress % 128) + 128);
    progress >>>= 7;
  }
  const data = [16,...time,progress,24,mode,40,255,255,255,7,58,text.length,...text];
  return [10,data.length,...data];
}
const browser = await puppeteer.launch({
  executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  pipe:true,headless:true,enableExtensions:true,args:['--mute-audio']
});
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/',import.meta.url)));
  const [p] = await browser.pages();
  const requests = [], errors = [];
  p.setDefaultTimeout(6000);
  await p.setViewport({width:1440,height:960});
  p.on('pageerror',e=>errors.push(e.message));
  await p.setRequestInterception(true);
  p.on('request',req=>{
    const u = new URL(req.url());
    if (u.protocol === 'chrome-extension:') return req.continue();
    if (req.method() !== 'GET') { errors.push('unexpected write'); return req.abort(); }
    if (u.hostname === 'i0.hdslb.com' && u.pathname === '/bad.json') return req.respond({status:404});
    if (u.hostname === 'i0.hdslb.com' && u.pathname === '/good.json') return req.respond({contentType:'application/json',
      body:JSON.stringify({body:[null,{from:-1,to:2,content:'skip'},{from:2,to:6,content:'<b>字幕</b>'}]})});
    if (u.hostname === 'i0.hdslb.com') return req.respond({contentType:'image/gif',body:Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64')});
    if (u.hostname !== 'api.bilibili.com') return req.abort();
    const data = obj => req.respond({contentType:'application/json',body:JSON.stringify({code:0,data:obj})});
    if (u.pathname.endsWith('/view')) return data({aid:42,bvid:'BV0000000001',title:'视频',owner:{name:'作者',mid:7},pages:[{cid:9,part:'1'}],stat:{view:1,reply:1},pubdate:1});
    if (u.pathname.endsWith('/playurl') || u.pathname.endsWith('/archive/relation')) return data({});
    if (u.pathname.endsWith('/player/v2')) return data({subtitle:{subtitles:[
      {lan:'invalid',subtitle_url:'https://i0.hdslb.com.evil/file'},
      {lan:'bad',subtitle_url:'//i0.hdslb.com/bad.json'},
      {lan:'good',subtitle_url:'//i0.hdslb.com/good.json'}
    ]}});
    if (u.pathname.endsWith('/seg.so')) {
      const part = Number(u.searchParams.get('segment_index'));
      requests.push(part);
      if (part === 4) return req.respond({status:503});
      if (part === 3) return req.respond({status:412});
      const t = (part-1) * 360000 + 1000;
      return req.respond({contentType:'application/octet-stream',body:Buffer.from([
        ...element(t,1,'<b>一</b>'),...element(t,1,'<b>一</b>'),...element(t,7,'script'),
        ...element(t,5,'顶部'),...element(t,4,'底部'),...element(t,1,'屏蔽')
      ])});
    }
    if (u.pathname.endsWith('/list.so')) {
      requests.push('xml');
      return req.respond({contentType:'text/xml',body:'<i><d p="1081,1,25,255">XML</d><d p="1081,8,25,255">script</d></i>'});
    }
    if (u.pathname.endsWith('/reply/main')) return data({cursor:{is_end:true},replies:[{mid:7,rpid_str:'99',member:{uname:'作者'},action:1,
      content:{message:'[笑] 00：05 @作者 BV0000000002 <b>描述</b> '+ '文'.repeat(200),at_name_to_mid:{作者:7},
        emote:{'[笑]':{url:'//i0.hdslb.com/face.png'}},pictures:[{img_src:'//i0.hdslb.com/photo.png'},{img_src:'javascript:alert(1)'}]}}]});
    return req.abort();
  });
  await p.goto('chrome-extension://' + ext.id + '/app.html#watch?id=BV0000000001');
  await p.waitForSelector('.dm-toggle');
  await p.evaluate(()=>{
    window.submissions = [];
    chrome.tabs.sendMessage = async (_,message) => {
      if (message.type !== 'light-submit') return;
      submissions.push(message);
      return {ok:true};
    };
    localStorage.dmWords = '屏蔽';
    const v = document.querySelector('video');
    Object.defineProperties(v,{readyState:{value:4},duration:{value:1800},paused:{value:false},currentTime:{value:361,writable:true}});
    document.querySelector('.dm-options .field').value = '屏蔽';
  });
  const clock = t=>p.$eval('video',(v,t)=>{
    v.currentTime = t;
    for (const name of ['seeking','seeked','timeupdate']) v.dispatchEvent(new Event(name));
  },t);
  assert.deepEqual(requests,[]);
  await p.click('.dm-toggle');
  await p.waitForSelector('.dm-layer span');
  assert.deepEqual(requests,[2]);
  const cues = ()=>p.$$eval('.dm-layer span',nodes=>nodes.map(n=>n.textContent));
  assert.deepEqual(await cues(),['<b>一</b>','顶部','底部']);
  assert.equal(await p.$('.dm-layer b'),null);
  assert.equal(await p.$$eval('.dm-layer span',nodes=>new Set(nodes.map(n=>n.style.top)).size),3);
  await p.click('.dm-config');
  await p.select('.dm-area','75');
  await p.select('.dm-speed','2');
  await p.click('.dm-bottom');
  assert.deepEqual(await cues(),['<b>一</b>','顶部']);
  assert.equal(await p.$eval('.dm-layer span',n=>n.getAnimations()[0].effect.getTiming().duration),3750);
  await p.click('.dm-config');
  const other = await browser.newPage();
  await other.bringToFront();
  await p.waitForFunction(()=>document.hidden && !document.querySelector('.dm-layer span'),{polling:50});
  await clock(721);
  assert.deepEqual(requests,[2]);
  await p.bringToFront();
  await p.waitForSelector('.dm-status button');
  assert.deepEqual(requests,[2,3]);
  await clock(361);
  assert.deepEqual(await cues(),['<b>一</b>','顶部']);
  await clock(1081);
  await p.waitForFunction(()=>document.querySelector('.dm-layer')?.textContent==='XML');
  await clock(1);
  assert.deepEqual(requests,[2,3,4,'xml']);
  await p.click('.dm-toggle');
  await clock(361);
  assert.deepEqual(await cues(),[]);
  assert.deepEqual(requests,[2,3,4,'xml']);
  await p.click('button.captions');
  await p.waitForSelector('select.captions[aria-busy=false]');
  assert.equal(await p.$eval('select.captions',s=>s.value),'');
  await p.select('select.captions','1');
  await p.waitForFunction(()=>document.querySelector('video').textTracks[0]?.mode==='showing');
  assert.deepEqual(await p.$eval('video',v=>Array.from(v.textTracks[0].cues,c=>c.text)),['&lt;b>字幕&lt;/b>']);
  await p.select('select.captions','');
  assert.equal(await p.$eval('video',v=>v.textTracks[0].mode),'disabled');
  await p.click('.send-dm');
  await p.type('dialog input.field','test');
  await p.select('dialog select','4');
  await p.$eval('dialog input[type=color]',input=>input.value='#012345');
  await p.click('dialog .confirm');
  await p.waitForSelector('dialog',{hidden:true});
  const sent = await p.evaluate(()=>submissions[0].fields);
  assert.equal(sent.color,0x012345);
  assert.equal(sent.mode,'4');
  assert.equal(sent.progress,361000);
  await p.click('.tab-comments');
  await p.waitForSelector('.reply-emote');
  assert.equal(await p.$$eval('.reply-link',links=>links.length),2);
  assert.equal(await p.$('.reply b'),null);
  assert.equal(await p.$eval('.comment-like',b=>b.ariaPressed),'true');
  await p.click('.reply-fold');
  assert.equal(await p.$('.reply-clamped'),null);
  await p.click('.time-link');
  assert.equal(await p.$eval('video',v=>v.currentTime),5);
  assert.equal(await p.$$eval('.reply-image',links=>links.length),1);
  await p.click('.reply-image');
  await p.waitForSelector('.reply-preview[open]');
  await p.keyboard.press('Escape');
  await p.type('.reply-filter','作者');
  assert.equal(await p.$eval('.reply',row=>row.hidden),true);
  await p.$eval('.reply-filter',input=>{input.value='';input.dispatchEvent(new Event('input'));});
  await p.click('.comments>.comment-write');
  await p.click('.insert-time');
  await p.keyboard.press('Escape');
  await p.click('.reply .comment-write');
  assert.equal(await p.$eval('dialog[open] textarea',e=>e.value),'');
  await p.keyboard.press('Escape');
  await p.click('.comments>.comment-write');
  assert.equal(await p.$eval('dialog[open] textarea',e=>e.value),'00:05 ');
  await p.click('dialog[open] .confirm');
  await p.waitForSelector('dialog',{hidden:true});
  assert.equal(await p.evaluate(()=>sessionStorage.getItem('commentDraft:42:0')),null);
  await p.evaluate(()=>{localStorage.privateMode='on';});
  await p.click('.comments>.comment-write');
  await p.type('dialog[open] textarea','private');
  await p.evaluate(()=>{localStorage.privateMode='off';});
  await p.type('dialog[open] textarea','!');
  await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(()=>sessionStorage.getItem('commentDraft:42:0')),null);
  assert.equal(await p.evaluate(()=>submissions.length),2);
  assert.deepEqual(errors,[]);
  console.log('PASS: timed segments, background, filters, XML fallback, captions, mock sends, rich comments, drafts and privacy');
} finally { await browser.close(); }
