import {mkdtempSync,cpSync,readFileSync,writeFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const dir = realpathSync(mkdtempSync(join(tmpdir(),'light-upgrade-')));
const src = fileURLToPath(new URL('../extension/',import.meta.url));
const manifest = readFileSync(src+'manifest.json','utf8');
const browser = await puppeteer.launch({
  executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  pipe:true,headless:true,enableExtensions:true,args:['--mute-audio']
});
try {
  const [control] = await browser.pages();
  await control.goto('chrome://extensions/');
  await control.evaluate(()=>chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode:true}));
  cpSync(src,dir,{recursive:true});
  writeFileSync(join(dir,'manifest.json'),JSON.stringify({...JSON.parse(manifest),version:'0.4.2'}));
  const ext = await browser.installExtension(dir);
  const base = 'chrome-extension://' + ext.id + '/';
  const p = await browser.newPage();
  p.setDefaultTimeout(9000);
  await p.bringToFront();
  await p.goto(base+'app.html#settings');
  await p.waitForFunction(async () => (await chrome.scripting.getRegisteredContentScripts()).length === 3);
  await p.evaluate(()=>{localStorage.resumeTest='kept'});
  await p.setViewport({width:1220,height:840});
  p.on('pageerror',e=>console.log('error',e.message.slice(0,140)));
  const settings='https://www.bilibili.com/#settings';
  const view=()=>p.waitForFrame(f=>f.url().startsWith(base+'app.html'));
  let checks = 0;
  await p.setRequestInterception(true);
  p.on('request',req => {
    if (req.url().startsWith('https://www.bilibili.com/')) return req.respond({contentType:'text/html',body:'<html><body>test</body></html>'});
    if (req.url().startsWith('https://api.github.com/')) {
      checks++;
      const name = 'Bilibili-Simple-0.5.0.zip';
      const url = 'https://github.com/YoisakiKnd/bilibiliSimple/releases/download/v0.5.0/' + name;
      return req.respond({contentType:'application/json',headers:{'access-control-allow-origin':'*'},
        body:JSON.stringify({tag_name:'v0.5.0',assets:[{name,state:'uploaded',browser_download_url:url}]})});
    }
    return req.continue();
  });
  await p.goto(settings);
  let app=await view();
  await app.waitForSelector('.check-update');
  assert.equal(checks,0);
  await app.click('.check-update');
  await app.waitForSelector('.check-update:enabled');
  assert.equal(checks,1);
  assert((await app.$eval('.updates [role=status] a',el=>el.href)).endsWith('/Bilibili-Simple-0.5.0.zip'));
  writeFileSync(join(dir,'manifest.json'),manifest);
  await app.click('.check-update');
  await app.waitForSelector('.apply-update');
  assert.equal(checks,1,'detect a staged update without a second network request');
  const reloaded=p.waitForNavigation({waitUntil:'domcontentloaded'});
  await app.click('.apply-update');
  await reloaded;
  app=await view();
  await app.waitForSelector('.check-update');
  assert.equal(p.url(),settings);
  assert.equal(await app.evaluate(()=>chrome.runtime.getManifest().version),JSON.parse(manifest).version);
  assert.equal(await app.evaluate(()=>localStorage.resumeTest),'kept');
  console.log('PASS: staged upgrade, explicit runtime reload, settings restored, data kept');
} finally {await browser.close();rmSync(dir,{recursive:true,force:true})}
