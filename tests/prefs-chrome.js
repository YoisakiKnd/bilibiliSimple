// Isolated profile. No account, network access, or writes to real settings.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless:true, pipe:true, enableExtensions:true
});
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/',import.meta.url)));
  const [page] = await browser.pages();
  const errors = [];
  page.on('pageerror',error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.setViewport({width:1280,height:800});
  await page.setRequestInterception(true);
  const base = 'chrome-extension://' + ext.id + '/app.html';
  page.on('request',req => {
    if (req.url().startsWith('https://www.bilibili.com/')) return req.respond({contentType:'text/html',body:'<html></html>'});
    if (!req.url().startsWith('http')) return req.continue();
    errors.push(req.url());
    return req.abort();
  });
  await page.goto(base + '#settings');
  await page.waitForFunction(async () => (await chrome.scripting.getRegisteredContentScripts()).length === 3);
  await page.goto('https://www.bilibili.com/#settings');
  await page.bringToFront();
  const app = await page.waitForFrame(frame => frame.url().startsWith(base));
  await app.waitForSelector('.prefs-nav button');
  assert.equal(await app.$('.prefs details[open]'),null);
  const jump = async id => {
    await app.click('[aria-controls=prefs-' + id + ']');
    assert.equal(await app.evaluate(() => document.activeElement.id),'prefs-' + id);
  };
  await app.select('.prefs select','dark');
  await app.waitForSelector('html[data-theme=dark]');
  await jump('privacy');
  await app.click('[name=privateMode]');
  await app.waitForFunction(() => localStorage.privateMode === 'on');
  await jump('takeover');
  await app.click('[name=watch]');
  await app.waitForFunction(async () => (await chrome.scripting.getRegisteredContentScripts({ids:['light-watch']}))[0].js.includes('manual.js'));
  await app.click('input[name=queue]');
  await app.waitForFunction(() => !document.querySelector('nav a[href$="#queue"]'));
  await app.click('.prefs-advanced summary');
  await app.waitForSelector('[data-show=hot]');
  await app.click('[data-show=hot]');
  await app.waitForSelector('[data-show=hot][aria-pressed=false]');
  await app.click('[data-move=hot]:enabled');
  await app.waitForFunction(async () => (await chrome.storage.local.get('navOrder')).navOrder?.length > 2);

  await jump('data');
  await app.evaluate(() => {
    localStorage.queue = JSON.stringify([{id:'BV1qW4y1a7fU',title:'测试',token:'secret'}]);
    localStorage.recent = localStorage.queue;
    localStorage.searchHistory = '["secret"]';
    sessionStorage.listingCache = 'cached';
    sessionStorage.batch = 'keep';
    HTMLAnchorElement.prototype.click = async function() {
      window.backup = await (await fetch(this.href)).text();
    };
  });
  await app.click('.export-data');
  await app.waitForFunction(() => window.backup);
  assert.doesNotMatch(await app.evaluate(() => window.backup),/secret|token/);
  await app.evaluate(() => { localStorage.queue = '[]'; localStorage.recent = '[]'; });
  const upload = async invalid => app.evaluate(invalid => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([invalid ? '{}' : window.backup],'backup.json',{type:'application/json'}));
    const input = document.querySelector('.prefs [type=file]');
    input.files = transfer.files;
    // Emulate a disk read spanning a paint, long enough for a disabled button
    // to lose focus before the browser records the modal opener.
    input.files[0].arrayBuffer = async function() {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return File.prototype.arrayBuffer.call(this);
    };
    input.dispatchEvent(new Event('change'));
  },invalid);
  await upload(true);
  await app.waitForFunction(() => document.querySelector('#toast').textContent.includes('无效'));
  assert.equal(await app.$('.prefs dialog[open]'),null);
  for (const escape of [true,false]) {
    await app.focus('.import-data');
    await upload(false);
    await app.waitForSelector('.prefs dialog[open] .actions button:first-child:focus',{visible:true});
    assert.equal(await app.evaluate(() => localStorage.queue),'[]');
    if (escape) {
      // Send keys to the focused frame after it has painted the modal.
      await app.waitForFunction(() => document.hasFocus() && document.activeElement.closest('dialog:modal'));
      await app.evaluate(() => new Promise(requestAnimationFrame));
      await page.keyboard.press('/');
      assert(await app.$('.prefs dialog:focus-within'));
      await page.keyboard.press('Tab');
      await app.waitForSelector('.prefs dialog .confirm-action:focus');
      await page.keyboard.press('Escape');
    } else await app.click('.prefs dialog[open] .actions button:first-child');
    await app.waitForFunction(() => !document.querySelector('.prefs dialog'));
    assert(await app.$('.import-data:focus'),'restore import button focus after closing the preview');
    assert.equal(await app.evaluate(() => localStorage.queue),'[]');
  }
  await upload(false);
  await app.waitForSelector('.prefs dialog[open]');
  await app.click('[name=restore-settings]');
  await app.click('[name=restore-history]');
  await app.click('.confirm-action');
  await app.waitForFunction(() => JSON.parse(localStorage.queue).length === 1);
  assert.equal(await app.evaluate(() => localStorage.recent),'[]');
  await app.click('.prefs-data summary');
  await app.click('.clear-cache');
  await app.click('.confirm-action');
  await app.waitForFunction(() => !document.querySelector('.prefs dialog'));
  assert.deepEqual(await app.evaluate(() => [sessionStorage.listingCache ?? null,sessionStorage.batch,localStorage.privateMode]),[null,'keep','on']);
  await app.click('.reset-settings');
  await app.click('.confirm-action');
  await app.waitForSelector('html[data-theme=auto] .prefs-data:not(:has(dialog))');
  assert.equal(await app.evaluate(() => localStorage.getItem('privateMode')),null);
  assert.equal(await app.evaluate(() => JSON.parse(localStorage.queue)[0].title),'测试');
  assert.equal(await app.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts({ids:['light-watch']}))[0].js.includes('manual.js')),false);
  await page.setViewport({width:390,height:800});
  assert(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors,[]);
  console.log('PASS: settings navigation, private mode, modules, routes, backup preview, selective import, cache and reset');
} finally { await browser.close(); }
