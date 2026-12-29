// Private browser, synthetic CSRF field and fully intercepted traffic. Never
// perform account actions against real Bilibili endpoints in tests.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  pipe:true,headless:true,enableExtensions:true,args:['--mute-audio','--window-size=1440,960']
});
const bvid = 'BV0000000001';
const owner = {name:'示例作者',mid:7};
const entry = {aid:42,bvid,title:'示例视频',copyright:1,owner,pages:[{cid:19,part:'示例'}],stat:{view:1,reply:1},pubdate:1};
const csrf = 'b'.repeat(32);
const posts = [],reads = [],errors = [];
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/',import.meta.url)));
  const [p] = await browser.pages();
  p.setDefaultTimeout(4500);
  await p.setViewport({width:1440,height:960});
  p.on('pageerror',e=>errors.push(e.message));
  await p.setRequestInterception(true);
  p.on('request',req=>{
    const u = new URL(req.url());
    const path = u.pathname;
    if (u.protocol === 'chrome-extension:') return req.continue();
    if (u.hostname === 'www.bilibili.com') return req.respond({contentType:'text/html',body:'<html></html>'});
    if (u.hostname === 'i0.hdslb.com') return req.respond({contentType:'application/json',body:JSON.stringify({body:[{from:0,to:2,content:'<i>字幕'}]})});
    if (u.hostname !== 'api.bilibili.com') return req.abort();
    function json(data,code=0) {
      return req.respond({contentType:'application/json',headers:{'access-control-allow-origin':'https://www.bilibili.com','access-control-allow-credentials':'true'},
        body:JSON.stringify({code,data,message:code ? '操作失败' : 'OK'})});
    }
    if (req.method()==='POST') {
      const fields = Object.fromEntries(new URLSearchParams(req.postData()));
      posts.push({path,fields});
      return json(null,fields.message==='拒绝' ? -1 : 0);
    }
    reads.push(path);
    if (path.endsWith('/view')) return json({...entry,ugc_season:{title:'合集',sections:[{episodes:[entry,{bvid:'BV0000000002',title:'第二集'}]}]}});
    if (path.endsWith('/archive/relation')) return json({like:false,coin:0,attention:false,favorite:false});
    if (path.endsWith('/playurl')) return json({});
    if (path.endsWith('/card')) return json({card:owner,follower:123,archive_count:1});
    if (path.endsWith('/nav')) return json({isLogin:true,mid:8,uname:'测试账号',money:20,level_info:{current_level:5}});
    if (path.endsWith('/list-all')) return json({list:[{id:10,title:'收藏一',fav_state:1},{id:20,title:'收藏二',fav_state:0}]});
    if (path.endsWith('/player/v2')) return json({subtitle:{subtitles:[{lan_doc:'中文',subtitle_url:'//i0.hdslb.com/sub.json'}]}});
    if (path.endsWith('/reply/main') || path.endsWith('/reply/reply')) {
      const main = path.endsWith('/main');
      return json({cursor:{is_end:true},page:{count:1},replies:[{mid:7,member:{uname:'示例作者'},like:2,rcount:main ? 1 : 0,
        rpid_str:main?'123':'234',content:{message:'测试'}}]});
    }
    if (path.includes('/feed/')) return json({items:[{id_str:'555',modules:{module_author:owner,
      module_dynamic:{desc:{text:'<b>图文动态</b>'},major:{archive:entry}}}}]});
    if (path.endsWith('/arc/search')) return json(null,-799);
    if (path.endsWith('/series/list')) return json({list:[{number:100,name:'第 100 期'}]});
    if (path.endsWith('/toview/web') || path.endsWith('/series/one') || path.endsWith('/popular') || path.endsWith('/ranking/v2')) return json({list:[entry],count:1});
    return req.abort();
  });
  const base = 'chrome-extension://' + ext.id + '/app.html';
  await p.goto(base+'#settings');
  await p.waitForFunction(async ()=>(await chrome.scripting.getRegisteredContentScripts()).length===3);
  await p.goto('https://www.bilibili.com/video/'+bvid+'/');
  const app = await p.waitForFrame(f=>f.url().startsWith(base));
  const click = async selector=>{await app.waitForSelector(selector,{visible:true});await app.click(selector);};
  const confirm = async () => {await click('dialog[open] .confirm');await app.waitForSelector('dialog[open]',{hidden:true});};
  await click('.like');
  await app.waitForFunction(()=>document.querySelector('#toast')?.innerText.includes('登录'));
  assert.equal(posts.length,0);
  assert(!reads.includes('/x/player/v2'));
  await p.evaluate(value=>{document.cookie='bili_jct='+value+'; path=/; Secure'},csrf);
  await click('.like');
  await app.waitForSelector('.like[aria-pressed=true]');
  await click('.like');
  await app.waitForSelector('.like[aria-pressed=false]');
  assert.deepEqual(posts.map(x=>x.fields.like),['1','2']);
  await click('.coin');
  await click('dialog .actions button:first-child');
  assert.equal(posts.length,2);
  await click('.coin');
  await app.select('dialog[open] select','2');
  await confirm();
  assert.equal(posts.at(-1).fields.multiply,'2');
  await click('.favorite');
  await click('dialog label:first-child input');
  await click('dialog label:last-child input');
  await confirm();
  assert.equal(posts.at(-1).fields.del_media_ids,'10');
  assert.equal(posts.at(-1).fields.add_media_ids,'20');
  await click('.watch-later');
  await app.waitForSelector('.watch-later[aria-pressed=true]');
  await click('.follow');
  await app.waitForSelector('.follow[aria-pressed=true]');
  await click('.send-dm');
  // Frame.type uses the top-level keyboard; target the focused extension frame instead.
  const dm = 'dialog[open] input.field';
  await click(dm);
  await app.waitForFunction(sel=>document.hasFocus() && document.activeElement.matches(sel),{},dm);
  await app.client.send('Input.insertText',{text:'Hello'});
  assert.equal(await app.$eval(dm,input=>input.value),'Hello');
  await confirm();
  assert.equal(posts.filter(x=>x.path==='/x/v2/dm/post').length,1);
  assert.equal(posts.at(-1).fields.oid,'19');
  assert.equal(posts.at(-1).fields.msg,'Hello');
  await click('.captions');
  await app.waitForFunction(()=>document.querySelector('video').textTracks[0]?.mode==='showing');
  assert.equal(await app.$eval('video',v=>v.textTracks[0].cues[0].text),'&lt;i>字幕');
  await app.select('.captions','');
  await click('.tab-collection');
  await app.type('.collection input','第二');
  assert.equal(await app.$$eval('.collection .episode',rows=>rows.length),1);
  assert.match(await app.$eval('.collection a',a=>a.href),/BV0000000002/);
  await click('.tab-comments');
  await click('.comments>.comment-write');
  await app.type('dialog textarea','拒绝');
  await click('dialog .confirm');
  await app.waitForFunction(()=>document.querySelector('dialog .notice')?.textContent==='操作失败');
  assert.equal(await app.$eval('dialog textarea',e=>e.value),'拒绝');
  await app.$eval('dialog textarea',e=>e.value='发布测试');
  await confirm();
  assert.equal(posts.at(-1).fields.message,'发布测试');
  await click('.comment-like');
  await app.waitForSelector('.comment-like[aria-pressed=true]');
  await click('.thread-toggle');
  await click('.thread .comment-write');
  await app.type('dialog textarea','Test');
  await confirm();
  assert.equal(posts.at(-1).fields.parent,'234');
  assert.equal(posts.at(-1).fields.root,'123');
  await click('.byline a');
  await app.waitForSelector('.profile');
  await app.waitForSelector('.grid .card');
  await click('.sources a[href*="order=all"]');
  await app.waitForSelector('.post');
  assert.equal(await app.$('.post b'),null);
  await click('.sources a[href*="order=uploads"]');
  await app.waitForSelector('.grid .card');
  assert.match(await app.$eval('.notice',e=>e.innerText),/视频动态/);
  assert.equal(reads.filter(path=>path.endsWith('/feed/space')).length,2);
  await click('nav .login');
  await app.waitForFunction(()=>document.querySelector('.profile')?.innerText.includes('测试账号'));
  await click('nav a[href$="#later"]');
  await click('.card .watch-later');
  await app.waitForSelector('.card .watch-later:enabled');
  assert(posts.at(-1).path.endsWith('/toview/del'));
  await click('nav a[href$="#hot"]');
  await click('.sources a[href*="rank"]');
  await app.waitForSelector('.rank');
  await click('.sources a[href*="weekly"]');
  await app.waitForSelector('.heading select');
  assert(posts.every(p=>p.fields.csrf === csrf));
  assert.deepEqual(errors,[]);
  console.log('PASS: signed-out guard, explicit interactions, cancel, failed draft, thread, captions, space, account and discovery');
} finally { await browser.close(); }
