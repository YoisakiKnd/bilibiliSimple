// Offline shell smoke test, including a real extension frame on a mock host.
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  pipe:true,headless:true,enableExtensions:true,args:['--window-size=1280,750']
});
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/',import.meta.url)));
  const base = 'chrome-extension://' + ext.id + '/app.html';
  const [p] = await browser.pages();
  const errors = [], suggestions = [];
  const cards = Array.from({length:32},(_,i) => ({bvid:'BV' + String(i+1).padStart(10,'0'),aid:i+1,title:'轻站 · 示例视频 ' + (i+1),owner:{name:'测试作者',mid:i+1},duration:100}));
  let requests = 0;
  p.setDefaultTimeout(5000);
  p.on('pageerror',e => errors.push(e.message));
  await p.setViewport({width:1280,height:750});
  await p.setRequestInterception(true);
  p.on('request',req => {
    const u = new URL(req.url());
    if (u.protocol === 'chrome-extension:') return req.continue();
    if (['www.bilibili.com','search.bilibili.com'].includes(u.hostname)) return req.respond({contentType:'text/html',body:'<html></html>'});
    if (u.hostname === 's.search.bilibili.com') {
      suggestions.push(u.searchParams.get('term'));
      if (u.searchParams.get('term') === '示例') return req.respond({status:412,headers:{'access-control-allow-origin':'*'}});
      return req.respond({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({result:{tag:[{value:'next <b>test</b>'}]}})});
    }
    if (u.hostname !== 'api.bilibili.com') return req.abort();
    if (u.pathname.endsWith('/popular')) requests++;
    return req.respond({contentType:'application/json',body:JSON.stringify({code:0,data:{list:cards,item:cards,result:cards}})});
  });
  const input = async word => {
    await p.$eval('#query',q => {q.focus();q.select();});
    await p.keyboard.type(word);
  };
  const set = options => p.evaluate(options => chrome.storage.local.set(options),options);
  await p.goto(base+'#hot');
  await p.waitForSelector('.card');
  await p.click('#sidebar-toggle');
  await p.waitForSelector('.rail-mini');
  const folded = await p.$eval('#sidebar',a=>a.offsetWidth);
  await set({navOrder:['hot'],hiddenNav:['live']});
  await p.reload();
  await p.waitForSelector('.rail-mini #sidebar a');
  assert.equal(await p.$eval('#sidebar a',a=>a.hash),'#hot');
  assert.equal(await p.$('#sidebar a[href$="#live"]'),null);
  await p.click('#sidebar-toggle');
  await p.waitForFunction(w => document.querySelector('#sidebar').offsetWidth > w,{},folded);
  for (const width of [320,580,720,870,900,1280]) {
    await p.setViewport({width,height:750});
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('#query').clientWidth >= 80), 'header width '+width);
  }
  await p.waitForSelector('.card');
  await p.evaluate(()=>scrollTo(0,220));
  await p.click('.logo');
  await p.waitForFunction(()=>location.hash==='#home');
  await p.goBack();
  await p.waitForFunction(()=>location.hash==='#hot' && scrollY===220);
  await p.keyboard.press('/');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'query');
  await p.keyboard.type('offline');
  await wait(400);
  assert.deepEqual(suggestions,[]);
  await p.keyboard.press('Enter');
  await p.waitForFunction(()=>location.hash.includes('keyword=offline'));
  assert.equal(await p.evaluate(()=>localStorage.searchHistory),'["offline"]');
  await set({searchSuggestions:true});
  await input('next');
  await p.waitForSelector('.search-option',{visible:true});
  assert.equal(await p.$eval('.search-option',b=>b.textContent),'next <b>test</b>');
  assert.equal(await p.$('.search-option b'),null);
  assert.deepEqual(suggestions,['next']);
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  await p.waitForFunction(()=>JSON.parse(localStorage.searchHistory).length===2);
  await p.click('.logo');
  await p.waitForSelector('#sidebar a[href$="#home"][aria-current]');
  await p.click('#query');
  await p.click('.search-delete');
  assert.equal(await p.evaluate(()=>localStorage.searchHistory),'["offline"]');
  await p.click('.search-clear');
  assert.equal(await p.evaluate(()=>localStorage.searchHistory),undefined);
  await p.waitForSelector('.card');
  await input('示例');
  await p.waitForSelector('.search-option',{visible:true});
  assert.match(await p.$eval('.search-option',b=>b.textContent),/示例视频/);
  await input('cancel');
  await p.keyboard.press('Escape');
  await p.waitForSelector('#search-menu',{hidden:true});
  await p.evaluate(()=>{localStorage.privateMode='on';});
  await input('private');
  await wait(400);
  await p.keyboard.press('Enter');
  await p.waitForFunction(()=>location.hash.includes('keyword=private') && document.querySelector('h1')?.textContent.includes('private'));
  assert.deepEqual(suggestions,['next','示例']);
  assert.equal(await p.evaluate(()=>localStorage.searchHistory),undefined);
  await p.evaluate(()=>localStorage.removeItem('privateMode'));
  await p.waitForFunction(async ()=>(await chrome.scripting.getRegisteredContentScripts()).length===3);
  await p.goto('https://www.bilibili.com/#hot');
  const frame = previous => p.waitForFrame(f=>f!==previous && f.url().startsWith(base));
  let app = await frame();
  await app.waitForSelector('.card');
  assert.equal(await app.evaluate(()=>sessionStorage.listingCache?.includes('keyword=private') ?? false),false);
  const count = requests;
  if (process.env.PREVIEW) await p.screenshot({path:process.env.PREVIEW});
  await app.evaluate(()=>scrollTo(0,250));
  assert.equal(await app.evaluate(()=>scrollY),250);
  await app.click('.logo');
  await app.waitForFunction(()=>location.hash==='#home');
  await app.waitForSelector('.card');
  await app.evaluate(()=>scrollTo(0,160));
  assert.equal(await app.evaluate(()=>scrollY),160);
  await app.click('.tools a[href$="#settings"]');
  await p.waitForFunction(()=>location.hash==='#settings');
  for (const [direction,y] of [['goBack',160],['goBack',250],['goForward',160]]) {
    await p[direction]();
    app = await frame(app);
    await app.waitForSelector('.card');
    await app.waitForFunction(offset=>scrollY === offset,{},y);
  }
  assert.equal(requests,count,'Back should reuse the listing');
  // Cross-origin transitions unload the whole document, not just the iframe.
  await app.type('#query','hiking');
  await Promise.all([p.waitForNavigation(),p.keyboard.press('Enter')]);
  app = await frame(app);
  await app.waitForSelector('.card');
  await app.select('select[aria-label="排序"]','click');
  await app.waitForFunction(()=>location.hash.includes('order=click') && document.querySelector('.card'));
  await app.evaluate(()=>scrollTo(0,312));
  assert.equal(await app.evaluate(()=>scrollY),312);
  await Promise.all([p.waitForNavigation(),app.click('.tools a[href$="#settings"]')]);
  app = await frame(app);
  await app.waitForSelector('.prefs');
  await p.goBack();
  app = await frame(app);
  await app.waitForFunction(()=>location.hash.includes('order=click') && scrollY===312);
  assert.deepEqual(errors,[]);
  console.log('PASS: shell layout, history, private search, opt-in suggestions, nested Back/Forward and cross-origin restore');
} finally {await browser.close();}
