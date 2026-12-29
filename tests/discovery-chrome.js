// Offline, isolated profile. No network, account credentials or real clipboard.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  pipe:true,headless:true,enableExtensions:true,args:['--mute-audio']
});
const entry = i => ({bvid:'BV'+String(i).padStart(10,'0'),id:i,aid:i,title:'测试视频 '+i,
  owner:{name:'创作者 '+i,mid:i},pubdate:1700000000+i,duration:90,stat:{view:50000-i,danmaku:i}});
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/',import.meta.url)));
  const base = 'chrome-extension://'+ext.id+'/app.html';
  const [p] = await browser.pages();
  p.setDefaultTimeout(6000);
  await p.setViewport({width:1280,height:760});
  const errors = [],reads = [],writes = [];
  p.on('pageerror',e=>errors.push(e.message));
  await p.setRequestInterception(true);
  p.on('request',req=>{
    const u = new URL(req.url());
    if (u.protocol === 'chrome-extension:') return req.continue();
    if (req.method() !== 'GET') writes.push(req.url());
    if (u.hostname !== 'api.bilibili.com') return req.abort();
    const q = u.searchParams;
    reads.push(u);
    const json = (data,code=0)=>req.respond({contentType:'application/json',body:JSON.stringify({code,data})});
    if (u.pathname.endsWith('/feed/rcmd')) {
      const page = Number(q.get('fresh_idx'));
      return json({item:Array.from({length:16},(_,i)=>entry((page-1)*15+i+1))});
    }
    if (u.pathname.endsWith('/ranking/v2')) {
      if (q.get('rid') === '3') return json({list:[]});
      if (q.get('rid') === '1') return json(null,-352);
      return json({list:Array.from({length:26},(_,i)=>entry(i+1))});
    }
    if (u.pathname.endsWith('/search/type')) return json({result:[entry(80)],numPages:3});
    if (u.pathname.endsWith('/popular')) return q.get('pn') === '2' ? json(null,-352) : json({list:[entry(9)]});
    if (u.pathname.endsWith('/toview/web')) {
      if (reads.filter(x=>x.pathname === u.pathname).length === 1) return json(null,-352);
      return json({list:[],count:0});
    }
    if (u.pathname.endsWith('/nav')) return json({isLogin:true,mid:5});
    if (u.pathname.endsWith('/list-all')) return json({list:[{id:55,title:'示例收藏'}]});
    if (u.pathname.endsWith('/resource/list')) return json({medias:[entry(90+Number(q.get('pn')))],has_more:q.get('pn') === '1'});
    return req.abort();
  });
  await p.evaluateOnNewDocument(()=>{
    if (location.protocol !== 'chrome-extension:') return;
    navigator.clipboard.writeText = async value=>{window.copied=value;};
    localStorage.recent = JSON.stringify([{id:'BV0000000001',p:2,t:45,duration:90}]);
  });
  const click = async selector=>{await p.waitForSelector(selector,{visible:true});await p.click(selector);};
  const title = value=>p.waitForFunction(v=>document.querySelector('.video-card h3')?.textContent === '测试视频 '+v,{},value);
  const scrollEnd = ()=>p.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
  await p.goto(base+'#home');
  await title(1);
  assert.equal(await p.$eval('.progress',e=>e.style.width),'50%');
  assert.match(await p.$eval('.watched',e=>e.textContent),/P2.*00:45/);
  assert.equal(await p.$$eval('.card:first-child .video-stats span',nodes=>nodes.length),2);
  assert.equal(await p.$eval('.author',a=>a.hash),'#space?mid=1');
  assert.equal(await p.$eval('[name=continuousFeed]',e=>e.checked),false);
  assert.equal(reads.length,1);
  await p.evaluate(()=>{
    localStorage.queue = JSON.stringify(Array.from({length:300},(_,i)=>({id:'av'+(i+1)})));
  });
  await click('.card .save');
  assert.equal(await p.evaluate(()=>JSON.parse(localStorage.queue).at(-1).id),'av300');
  assert.match(await p.$eval('#toast',node=>node.textContent),/已满/);
  await p.evaluate(()=>delete localStorage.queue);
  await click('.card-more');
  await p.waitForSelector('.card-menu .watch-later');
  assert(await p.$('.card-listen'));
  assert.match(await p.$eval('.card-native',a=>a.href),/bs_original=1/);
  await click('.card-copy');
  await p.waitForFunction(()=>window.copied);
  assert.equal(await p.evaluate(()=>window.copied),'https://www.bilibili.com/video/BV0000000001/');
  await click('.card-more');
  await click('.card-block');
  await click('.block-form button');
  await title(2);
  assert.equal(reads.length,1);
  await click('.channels a[href$="rid=4"]');
  await title(26);
  await p.select('select[aria-label="排序"]','click');
  await title(2);
  await click('.channels a[href$="rid=3"]');
  await p.waitForFunction(()=>document.querySelector('.empty')?.innerText.includes('暂无上榜'));
  await p.goBack();
  await title(2);
  assert.equal(await p.$eval('select[aria-label="排序"]',el=>el.value),'click');
  assert.equal(reads.filter(u=>u.searchParams.get('rid') === '4').length,1);
  await click('.channels a[href$="rid=1"]');
  await p.waitForFunction(()=>document.querySelector('.empty')?.textContent.includes('限制'));
  assert.equal(reads.filter(u=>u.searchParams.get('rid') === '1').length,1);
  await p.goto(base+'#hot?order=rank&rid=4');
  await p.waitForSelector('.rank');
  assert.equal(await p.$eval('.rank',e=>e.textContent),'2');
  await click('.next');
  await p.waitForFunction(()=>document.querySelector('.rank')?.textContent === '21');
  await p.goto(base+'#search?keyword=猫&order=click&duration=1&tid=4');
  await title(80);
  assert.equal(await p.$eval('.sources a[href^="#live"]',a=>new URLSearchParams(a.hash.split('?')[1]).get('keyword')),'猫');
  await p.select('select[aria-label="视频分区"]','36');
  await p.waitForSelector('.next[href*="tid=36"]');
  assert.equal(reads.at(-1).searchParams.get('tids'),'36');
  await p.setViewport({width:360,height:760});
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.setViewport({width:1280,height:760});
  await p.goto(base+'#home');
  await title(2);
  const homeReads = ()=>reads.filter(u=>u.pathname.endsWith('/feed/rcmd')).length;
  const initial = homeReads();
  await click('[name=continuousFeed]');
  for (const next of [3,4]) {
    await scrollEnd();
    await p.waitForSelector('.next[href$="page='+next+'"]');
  }
  await scrollEnd();
  await p.waitForFunction(()=>document.querySelector('.browse-footer')?.textContent.includes('已连续加载 3 页'));
  assert.equal(homeReads(),initial+2);
  const ids = await p.$$eval('.card h3',nodes=>nodes.map(n=>n.textContent));
  assert.equal(new Set(ids).size,ids.length);
  assert(ids.length <= 48);
  await p.goto(base+'#hot');
  await title(9);
  await p.waitForFunction(()=>document.querySelector('.browse-footer')?.textContent.includes('限制'));
  assert.equal(reads.filter(u=>u.pathname.endsWith('/popular')).length,2);
  assert(await p.$('.next[href$="page=2"]'));
  await click('[name=continuousFeed]');
  const privacy = await p.evaluate(async ()=>{
    const {remember} = await import('./ui.js');
    const original = localStorage.recent;
    localStorage.privateMode = 'on';
    remember('recent',{id:'BV0000000011',p:1,t:10});
    const unchanged = localStorage.recent === original;
    delete localStorage.privateMode;
    remember('recent',{id:'BV0000000011',p:1,t:10});
    await chrome.storage.local.set({modules:{queue:false,listen:false,interact:false,live:false}});
    return unchanged && JSON.parse(localStorage.recent)[0].at > 0;
  });
  assert(privacy);
  await p.reload();
  await title(9);
  await click('.card-more');
  await p.waitForSelector('.card-menu');
  assert.equal(await p.$('.save,.card-listen,.watch-later,.card-playlist'),null);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.card-menu',{hidden:true});
  // The library hook owns these routes, including error and empty states.
  const before = reads.length;
  await p.goto(base+'#queue');
  await p.waitForFunction(()=>document.querySelector('main')?.textContent.includes('此模块已关闭'));
  await p.goto(base+'#recent?order=audio');
  await p.waitForFunction(()=>location.hash === '#recent' && document.querySelector('.sources'));
  assert.equal(await p.$('.sources a[href*="order=audio"]'),null);
  assert.equal(reads.length,before);
  await p.goto(base+'#later');
  await p.waitForFunction(()=>document.querySelector('.empty')?.textContent.includes('限制'));
  assert.equal(reads.length,before+1);
  await click('.empty button');
  await p.waitForFunction(()=>document.querySelector('.empty')?.textContent.includes('没有找到视频'));
  assert.equal(reads.length,before+2);
  await p.goto(base+'#fav?folder=55&order=pubtime&keyword=测试');
  await title(91);
  await click('.next');
  await title(92);
  const favorites = reads.filter(u=>u.pathname.endsWith('/resource/list'));
  assert.deepEqual(favorites.map(u=>u.searchParams.get('pn')),['1','2']);
  assert.equal(favorites[1].searchParams.get('media_id'),'55');
  assert.equal(favorites[1].searchParams.get('keyword'),'测试');
  assert.equal(favorites[1].searchParams.get('order'),'pubtime');
  assert(!reads.some(u=>/playurl|reply|archive\/relation/.test(u.pathname)));
  assert.deepEqual(writes,[]);
  assert.deepEqual(errors,[]);
  console.log('PASS: cards, copy, local filters, rank & partition, back, restrictions, search, bounded paging, no account writes');
} finally { await browser.close(); }
