// Synthetic local media only. Exercise real Chromium ended/seek events without
// depending on a Bilibili login, network availability, or the live catalog.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import puppeteer from 'puppeteer-core';

function media(video) {
  const inputs = video ? ['-f','lavfi','-i','color=c=teal:s=160x90:r=5'] : [];
  return execFileSync('ffmpeg',['-v','error',...inputs,'-f','lavfi','-i','anullsrc=r=24000:cl=mono',
    '-t','15','-c:v','libx264','-c:a','aac','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
}
const bytes = {audio:media(false),video:media(true)};
const list = [{id:'BV0000000002',title:'Second'}, {id:'BV0000000001',title:'First'}];
const browser = await puppeteer.launch({
  executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  pipe:true, headless:true, enableExtensions:true, args:['--mute-audio']
});
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/',import.meta.url)));
  const base = 'chrome-extension://' + ext.id + '/app.html#queue';
  const [page] = await browser.pages();
  const view = name => page.waitForFrame(f => f.url().startsWith('chrome-extension://' + ext.id + '/' + name + '.html'));
  let p;
  const loads = [], errors = [];
  page.setDefaultTimeout(7000);
  page.on('pageerror', e => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request', req => {
    const u = new URL(req.url());
    if (u.protocol === 'chrome-extension:') return req.continue();
    if (u.hostname === 'www.bilibili.com' && u.pathname === '/') {
      return req.respond({contentType:'text/html',body:'<!doctype html><body>Native page</body>'});
    }
    if (u.hostname === 'cdn.bilivideo.com') {
      const type = u.pathname.split('/')[1];
      const data = bytes[type];
      const start = Number(req.headers().range?.match(/bytes=(\d+)/)?.[1] || 0);
      const headers = {'accept-ranges':'bytes','content-range':'bytes '+start+'-'+(data.length-1)+'/'+data.length};
      return req.respond({status:206,contentType:type+'/mp4',headers,body:data.subarray(start)});
    }
    if (u.hostname !== 'api.bilibili.com') return req.abort();
    const q = u.searchParams;
    const id = q.get('bvid');
    const json = data => req.respond({contentType:'application/json',body:JSON.stringify({code:0,data})});
    if (u.pathname.endsWith('/view')) {
      const entry = list.find(v=>v.id===id);
      const pages = id === list[1].id ? [{cid:11,part:'Part 1'},{cid:12,part:'Part 2'}] : [{cid:21,part:'Last'}];
      return json({bvid:id, title:entry.title, owner:{name:'Demo',mid:1}, pages, stat:{view:2,reply:0},pubdate:1});
    }
    if (u.pathname.endsWith('/playurl')) {
      const audio = q.get('fnval') === '16';
      const key = (audio ? 'audio/' : 'video/') + q.get('cid');
      loads.push(key);
      const url = 'https://cdn.bilivideo.com/' + key;
      return json(audio ? {dash:{audio:[{baseUrl:url}]}} : {durl:[{url}],format:'mp4',quality:64});
    }
    return req.abort();
  });
  async function playing(key) {
    await p.waitForFunction(key => {
      const m = document.querySelector('audio,video');
      return m?.currentSrc.endsWith(key) && !m.paused && m.currentTime > 0;
    },{polling:100},key);
  }
  async function finish() {
    await p.$eval('video,audio',m=>{m.currentTime = m.duration - 0.15;});
  }
  const shellStyle = () => p.evaluate(() => {
    const style = selector => getComputedStyle(document.querySelector(selector));
    return {
      header:style('header').height, paper:style('header').backgroundColor,
      font:style('body').fontSize, nav:style('nav a').color,
      button:style('.pill').borderRadius, input:style('#query').fontSize
    };
  });
  await page.goto(base);
  await page.waitForFunction(async () => (await chrome.scripting.getRegisteredContentScripts()).length === 3);
  await page.evaluate(items => {localStorage.queue = JSON.stringify(items);},list);
  await page.goto('https://www.bilibili.com/#queue');
  p = await view('app');
  await p.waitForSelector('.play-all');
  await p.select('.queue-heading select','oldest');
  await p.waitForSelector('.play-all[href*="BV0000000001"]');
  await p.click('.play-all');
  await playing('video/11');
  const videoStyle = await shellStyle();
  assert.equal(videoStyle.font,'15px');
  assert.deepEqual(loads,['video/11']);
  await finish();
  await playing('video/12');
  await finish();
  await playing('video/21');
  assert.deepEqual(loads,['video/11','video/12','video/21']);
  await finish();
  await p.waitForFunction(() => document.querySelector('.notice')?.textContent.includes('清单已播完'));
  await p.click('.queue-strip button:first-of-type');
  await playing('video/11');
  await p.click('.listen');
  p = await view('player');
  await playing('audio/11');
  assert.equal(await p.$$eval('.queue-strip',bars=>bars.length),1);
  assert.deepEqual(await shellStyle(), videoStyle);
  await page.setViewport({width:360,height:740});
  await p.click('#open');
  await p.waitForSelector('dialog[open]');
  assert(await p.evaluate(() => document.activeElement.id === 'link' && document.documentElement.scrollWidth === innerWidth));
  await p.click('#cancel');
  await page.setViewport({width:800,height:600});
  await p.click('#back');
  p = await view('app');
  await playing('video/11');
  assert(p.url().includes('list=oldest'));
  assert(!page.url().includes('list='));
  await p.click('.queue-strip button:last-child');
  assert(!p.url().includes('list='));
  await p.click('nav a[href$="#queue"]');
  await p.waitForSelector('.listen-all');
  loads.length = 0;
  await p.click('.listen-all');
  p = await view('player');
  await playing('audio/21');
  assert.deepEqual(loads,['audio/21']);
  await p.select('#sleep','15');
  const other = await browser.newPage();
  await other.bringToFront();
  assert(await p.evaluate(() => document.hidden));
  await finish();
  await playing('audio/11');
  await finish();
  await playing('audio/12');
  assert.equal(page.url(),'https://www.bilibili.com/video/BV0000000001/?p=2#listen');
  await page.bringToFront();
  assert.equal(await p.$eval('#sleep',s=>s.value),'15');
  await finish();
  await p.waitForFunction(() => document.querySelector('#badge')?.textContent === '清单已听完');
  assert.deepEqual(loads,['audio/21','audio/11','audio/12']);
  await p.click('.queue-strip button:first-of-type');
  await playing('audio/21');
  await p.select('#mode','stop');
  await finish();
  await p.waitForFunction(() => document.querySelector('#badge')?.textContent === '已听完');
  assert.equal(loads.length,4);
  await other.goto(base);
  await other.evaluate(() => chrome.storage.local.set({theme:'dark'}));
  await p.waitForSelector('html[data-theme="dark"]');
  const night = await shellStyle();
  await other.evaluate(() => chrome.storage.local.set({theme:'light'}));
  await p.waitForSelector('html[data-theme="light"]');
  assert.notEqual((await shellStyle()).paper,night.paper);
  await other.evaluate(() => localStorage.removeItem('queue'));
  await p.waitForFunction(() => !document.querySelector('.queue-strip'),{polling:100});
  assert(!await p.evaluate(() => history.state.list));
  await page.goBack();
  await (await view('app')).waitForSelector('main .empty');
  assert.equal(page.url(),'https://www.bilibili.com/#queue');
  assert.deepEqual(errors,[]);
  console.log('PASS: order, no prefetch, parts, cross-video, list end, video/audio handoff, timer, stop mode, shared UI, theme sync');
} finally { await browser.close(); }
