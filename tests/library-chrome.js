// Isolated profile, synthetic library data and a hard GET-only network boundary.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  pipe:true,headless:true,enableExtensions:true,args:['--mute-audio']
});
const videos = [1,2].map(n=>({id:'BV000000000'+n,title:'视频'+n,author:'作者'+n,p:n,t:n*15,duration:n*480}));
const list = videos.map((v,i)=>({...v,bvid:v.id,aid:i+1,progress:i === 0 ? 15 : -1}));
const requests = [],errors = [];
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/',import.meta.url)));
  const [p] = await browser.pages();
  p.setDefaultTimeout(5000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.setRequestInterception(true);
  p.on('request',req => {
    const u = new URL(req.url());
    if (u.protocol === 'chrome-extension:') return req.continue();
    if (req.method() !== 'GET') errors.push('unexpected write: '+u.pathname);
    if (req.method() !== 'GET' || u.hostname !== 'api.bilibili.com') return req.abort();
    requests.push(u);
    const json = data => req.respond({contentType:'application/json',body:JSON.stringify({code:0,data})});
    const path = u.pathname;
    if (path.endsWith('/feed/all')) return json({items:list.map((archive,i)=>({modules:{module_author:{mid:i+1,name:'作者'+(i+1)},module_dynamic:{major:{archive}}}}))});
    if (path.endsWith('/nav')) return json({isLogin:true,mid:5,uname:'临时账号'});
    if (path.endsWith('/nav/stat')) return json({following:5,follower:1,dynamic_count:3});
    if (path.endsWith('/list-all')) return json({list:[{id:1,title:'第一组'},{id:2,title:'第二组'}]});
    if (path.endsWith('/resource/list')) return json({medias:list});
    if (path.endsWith('/toview/web')) return json({list,count:list.length});
    if (path.endsWith('/card')) return json({card:{name:'示例作者',live_room:{roomid:99,liveStatus:1}}});
    if (path.endsWith('/arc/search')) return json({list:{vlist:list},page:{count:2}});
    if (path.endsWith('/seasons_series_list')) return json({items_lists:{season_list:[{meta:{season_id:23,name:'系列'}}]}});
    if (path.endsWith('/seasons_archives_list')) return json({archives:list,page:{total:2}});
    if (path.endsWith('/view')) return json({});
    return req.abort();
  });
  const base = 'chrome-extension://'+ext.id+'/app.html';
  const show = async (hash,selector) => {await p.goto(base+hash);await p.waitForSelector(selector,{visible:true});};
  const click = async selector => {await p.waitForSelector(selector,{visible:true});await p.click(selector);};
  const titles = () => p.$$eval('.grid h3',nodes=>nodes.map(v=>v.innerText));
  await show('#queue','.new-list');
  await p.evaluate(items => {
    localStorage.queue = JSON.stringify(items);
    localStorage.recent = JSON.stringify([{...items[0],at:Date.now()},items[1]]);
    localStorage.liveHistory = JSON.stringify([{roomid:'85',title:'历史直播',at:Date.now()}]);
  },videos);
  await p.reload();
  await click('.library-batch');
  await click('.library-manage input');
  await click('.save-selection');
  await p.type('dialog[open] input','一号清单');
  await click('dialog[open] .confirm');
  await p.waitForSelector('select[aria-label="本地清单"] option:nth-child(2)');
  const id = await p.evaluate(()=>JSON.parse(localStorage.playlists)[0].id);
  await p.select('select[aria-label="本地清单"]',id);
  await p.waitForSelector('.play-all[href*="'+id+'"]');
  await click('.library-batch');
  await click('.card:first-child .library-edit button:last-child');
  await p.waitForFunction(()=>document.querySelector('.grid h3')?.textContent==='视频2');
  assert.deepEqual(await titles(),['视频2','视频1']);
  assert.deepEqual(await p.evaluate(()=>JSON.parse(localStorage.queue)),videos);
  await click('.card .library-edit input');
  await click('.library-manage .library-alert');
  await click('dialog .confirm');
  await p.waitForFunction(()=>document.querySelectorAll('.grid .card').length===1);
  await click('.card .save');
  await click('dialog .confirm');
  await p.waitForSelector('main .empty');
  assert.deepEqual(await p.evaluate(()=>JSON.parse(localStorage.queue)),videos);
  await click('.new-list');
  await p.type('dialog input','二号清单');
  await click('dialog .confirm');
  await p.waitForSelector('select[aria-label="本地清单"] option:nth-child(3)');
  await click('main > .library-tools .library-alert');
  await click('dialog .confirm');
  await p.waitForSelector('.grid .card');
  assert.deepEqual(await p.evaluate(()=>JSON.parse(localStorage.playlists).map(row=>row.name)),['一号清单']);
  await show('#recent','.history-day');
  assert.deepEqual(await p.$$eval('.history-day',nodes=>nodes.map(n=>n.textContent)),['今天','更早的记录']);
  await p.select('select[aria-label="记录日期"]','1');
  assert.deepEqual(await titles(),['视频1']);
  await click('.history-remove');
  await p.waitForSelector('main .empty');
  assert.deepEqual(await p.evaluate(()=>JSON.parse(localStorage.recent)),[videos[1]]);
  await click('.sources a[href$="order=live"]');
  await p.waitForSelector('.grid a[href$="room=85"]');
  await click('.history-remove');
  await p.waitForSelector('main .empty');
  assert.equal(requests.length,0);
  await show('#account','.profile button');
  assert(!requests.some(u=>u.pathname.endsWith('/nav/stat')));
  await click('.profile button');
  await p.waitForFunction(()=>document.querySelector('.profile')?.innerText.includes('关注 5'));
  await show('#following','.sources select');
  await p.select('.sources select','2');
  await p.waitForFunction(()=>document.querySelector('.grid h3')?.innerText==='视频2');
  assert.equal(requests.at(-1).searchParams.get('host_mid'),'2');
  await click('.sources a[href*="order=all"]');
  await p.waitForSelector('.post');
  assert.equal(await p.$$eval('.post',rows=>rows.length),1);
  await show('#space?mid=2&order=uploads','.library-search input');
  await p.waitForSelector('.profile a[href$="room=99"]');
  await p.type('.library-search input','测试');
  await Promise.all([
    p.waitForResponse(res=>new URL(res.url()).searchParams.get('keyword')==='测试'),
    click('.library-search button')
  ]);
  await p.waitForSelector('.grid .card');
  await click('.sources a[href*="collections"]');
  await click('.library-collections a');
  await p.waitForSelector('article.card');
  assert.deepEqual(await titles(),['视频1','视频2']);
  await show('#fav','.heading select');
  await Promise.all([
    p.waitForResponse(res=>new URL(res.url()).searchParams.get('media_id')==='2'),
    p.select('.heading select','2')
  ]);
  await p.waitForSelector('article.card');
  await p.select('select[aria-label="筛选视频"]','short');
  assert.deepEqual(await titles(),['视频1']);
  await show('#later','.card .watch-later');
  await p.select('select[aria-label="筛选视频"]','finished');
  assert.deepEqual(await titles(),['视频2']);
  await click('.play-all');
  await p.waitForFunction(()=>location.hash.startsWith('#watch'));
  assert.deepEqual(await p.evaluate(()=>JSON.parse(sessionStorage.batch).map(v=>v.id)),[videos[1].id]);
  assert.deepEqual(await p.evaluate(()=>JSON.parse(localStorage.queue)),videos);
  // Simulate a cold host frame restored from a cached personal-list offset.
  // The CSS must be applied before app.js scrolls, not one layout later.
  await p.setViewport({width:1280,height:760});
  await p.evaluate(() => {
    localStorage.queue = JSON.stringify(Array.from({length:16},(_,i)=>({id:'av'+(i+1),title:'跨页返回清单时应当停留在离开前的滚动位置 · 书签 '+i})));
  });
  await p.evaluateOnNewDocument(() => {
    history.replaceState({scrollY:435},'');
    const scroll = window.scrollTo;
    window.scrollTo = (x,y) => {
      if (y === 435) window.styledAtRestore = !!document.querySelector('#library-style')?.sheet;
      scroll.call(window,x,y);
    };
  });
  await p.goto(base+'?restore#queue');
  await p.waitForFunction(()=>window.styledAtRestore !== undefined);
  assert.equal(await p.evaluate(()=>window.styledAtRestore),true);
  assert.equal(await p.evaluate(()=>scrollY),435);
  assert(!requests.some(u=>u.pathname.endsWith('/history/cursor')));
  assert.deepEqual(errors,[]);
  console.log('PASS: named and temporary queues, local history, UP filtering, uploads, collections, later/favorites, GET only');
} finally { await browser.close(); }
