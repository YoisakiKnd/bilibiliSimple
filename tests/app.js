// End-to-end smoke test against public Bilibili pages. No personal profile or account.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  // Keep fullscreen input coordinates inside the emulated screen, not 800×600.
  headless:true, pipe:true, enableExtensions:true, args:['--mute-audio','--window-size=1440,930','--screen-info={1440x930}']
});
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/', import.meta.url)));
  const base = 'chrome-extension://' + ext.id + '/';
  const [p] = await browser.pages();
  await p.setViewport({width:1440,height:930});
  const errors = [], requests = [];
  const view = (name = 'app') => p.waitForFrame(f => f.url().startsWith(base + name + '.html'), {timeout:10000});
  const at = url => p.waitForFunction(u => location.href === u, {timeout:8000}, url);
  p.on('pageerror',e => {if (p.frames().some(f=>f.url().startsWith(base))) errors.push(e.message);});
  p.on('request',r => requests.push(new URL(r.url()).pathname));
  const measure = async name => {
    await wait(3500);
    // The app frame runs in a separate renderer. Count live DOM and resource
    // entries across documents, rather than comparing only the outer JS heap.
    const docs = await Promise.all(p.frames().map(f => f.evaluate(() => ({
      elements:document.querySelectorAll('*').length, resources:performance.getEntriesByType('resource').length
    }))));
    console.log(name,{elements:docs.reduce((n,d)=>n+d.elements,0),resources:docs.reduce((n,d)=>n+d.resources,0)});
  };
  const site = 'https://www.bilibili.com/';
  // Exercise a real click from another origin, not just address-bar navigation.
  // Serve only the referring document locally; Chrome handles the actual click.
  async function followLink(origin, destination) {
    const fixture = origin + '/light-test-link';
    const handle = req => req.url() === fixture
      ? req.respond({contentType:'text/html', body:'<a>Open Bilibili</a>'})
      : req.continue();
    await p.setRequestInterception(true);
    p.on('request',handle);
    await p.goto(fixture);
    await p.setRequestInterception(false);
    p.off('request',handle);
    await p.$eval('a',(a,href) => { a.href = href; },destination);
    await p.click('a');
    return view();
  }
  await p.goto(site+'?bs_original=1',{waitUntil:'domcontentloaded'});
  assert(p.url().startsWith(site));
  await measure('Native home');
  requests.length = 0;
  let app = await followLink('https://t.bilibili.com',site);
  await app.waitForSelector('article img');
  await at(site);
  await measure('Simple home');
  assert(!requests.some(path => path.includes('/playurl') || path.includes('/reply')));
  assert.equal(await p.evaluate(() => document.scripts.length),0);
  assert(await app.evaluate(() => [...document.images].some(i => i.naturalWidth > 0)));
  assert.equal(await app.$('video'),null);
  assert((await app.$eval('.card a',a=>a.href)).startsWith(site+'video/'));
  if (process.env.PREVIEW) await p.screenshot({path:process.env.PREVIEW});
  await app.click('.save');
  await app.click('nav a[href$="#queue"]');
  await app.waitForFunction(() => document.querySelectorAll('article').length === 1);
  await at(site+'#queue');
  await app.click('nav a[href$="#hot"]');
  await at(site+'#hot');
  await app.waitForSelector('article');
  await p.goBack();
  await at(site+'#queue');
  await (await view()).waitForSelector('.play-all');
  await p.goForward();
  await at(site+'#hot');
  await (await view()).waitForSelector('article');
  const search = 'https://search.bilibili.com/all?keyword=python';
  app = await followLink('https://example.com',search+'&spm_id_from=feed');
  await app.waitForFunction(() => document.querySelector('h1')?.textContent.includes('python') && !!document.querySelector('article'));
  await at(search);
  const video = site+'video/BV1qW4y1a7fU/?p=2';
  app = await followLink('https://space.bilibili.com',video+'&t=23&spm_id_from=feed');
  await app.waitForFunction(() => document.querySelector('video')?.currentTime >= 23);
  await at(video+'&t=23');
  assert.equal(await app.$eval('.parts',s=>s.value),'2');
  assert(!requests.some(path => path.includes('/related') || path.includes('/reply')));
  // Check copy actions without touching the user's clipboard.
  await app.evaluate(()=>{ navigator.clipboard.writeText = async text => {window.copied = text;}; });
  await app.click('.copy-link');
  assert.equal(await app.evaluate(()=>window.copied),video);
  await p.keyboard.down('Shift');
  await app.click('.copy-link');
  await p.keyboard.up('Shift');
  assert((await app.evaluate(()=>window.copied)).startsWith(video+'&t='));
  assert(!requests.some(path => path.includes('/dm/')));
  await p.bringToFront();
  await app.$eval('video',v => v.play());
  const normal = await app.$eval('video',v => v.clientWidth);
  await app.click('.stage-wide');
  assert(await app.$eval('video',v => v.clientWidth) > normal);
  await app.click('.stage-wide');
  await app.click('.dm-toggle');
  await app.waitForSelector('.dm-layer span',{timeout:10000});
  await app.$eval('video',v=>v.pause());
  await app.waitForFunction(() => {
    const animations = document.querySelector('.dm-layer').getAnimations({subtree:true});
    return animations.length > 0 && animations.every(m => m.playState === 'paused');
  },{timeout:3000});
  await app.$eval('video',v=>v.play());
  await app.click('.stage-full');
  await app.waitForSelector('.stage.expanded',{timeout:5000});
  assert(await p.evaluate(() => document.fullscreenElement?.tagName === 'IFRAME'));
  await app.click('.stage-full');
  await app.waitForSelector('.stage.expanded',{hidden:true,timeout:5000});
  await app.click('.dm-toggle');
  assert.equal(await app.$('.dm-layer span'),null);
  await app.click('.tab-comments');
  await app.waitForSelector('.reply');
  await app.click('.thread-toggle');
  await app.waitForSelector('.thread .reply');
  await app.click('.reply-sort button:last-child');
  await app.waitForSelector('.reply');
  assert(requests.includes('/x/v2/reply/main') && requests.includes('/x/v2/reply/reply'));
  assert(!requests.some(path => path.includes('/related')));
  await app.click('.tab-related');
  await app.waitForSelector('.related .card');
  await app.click('.listen');
  const audio = await view('player');
  await audio.waitForFunction(() => document.querySelector('audio')?.currentTime >= 23);
  await at(video+'#listen');
  await audio.click('#back');
  app = await view();
  await app.waitForFunction(() => document.querySelector('video')?.currentTime >= 23);
  assert(p.url().startsWith(video));
  await app.click('nav a[href$="#recent"]');
  await app.waitForSelector('.progress');
  await app.click('.heading button');
  await app.click('.heading .actions button:first-child');
  assert(await app.$('.progress'));
  await app.click('.heading button');
  await app.click('.clear-recent');
  await app.waitForSelector('main .empty');
  await app.click('.tools a[href$="#settings"]');
  await app.waitForSelector('input[name=queue]');
  await app.click('input[name=queue]');
  await app.waitForFunction(() => !document.querySelector('nav a[href$="#queue"]'));
  // A longer module list can leave the takeover switch behind the sticky header.
  await app.$eval('input[name=watch]',el=>el.scrollIntoView({block:'center'}));
  await app.click('input[name=watch]');
  await app.waitForSelector('input[name=watch]:enabled:not(:checked)');
  await p.goto(video,{waitUntil:'domcontentloaded'});
  assert(!p.frames().some(f => f.url().startsWith(base)));
  await p.goto(video+'#listen',{waitUntil:'domcontentloaded'});
  await (await view('player')).waitForSelector('audio');
  await at(video+'#listen');
  assert.deepEqual(errors,[]);
  console.log('PASS: native addresses, history, search, video, danmaku, fullscreen, comments, threads, audio, resume, settings, bypass');
} finally {await browser.close();}
