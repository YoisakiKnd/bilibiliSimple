// Fresh Chrome profile. Only the current silent AAC chapter can be fetched.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import puppeteer from 'puppeteer-core';

const bytes = execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','anullsrc=r=24000:cl=mono',
  '-t','60','-c:a','aac','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
const ids = ['BV0000000001','BV0000000002','BV0000000003'];
const browser = await puppeteer.launch({
  executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  pipe:true, headless:true, enableExtensions:true, args:['--mute-audio'],
  ignoreDefaultArgs:['--disable-background-timer-throttling','--disable-renderer-backgrounding']
});
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/',import.meta.url)));
  const [page] = await browser.pages();
  const errors = [], views = [], requests = [], media = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror',e => errors.push(e.message));
  await page.evaluateOnNewDocument(() => {
    const handlers = window.handlers = {};
    const set = MediaSession.prototype.setActionHandler;
    MediaSession.prototype.setActionHandler = function(action,fn) {
      handlers[action] = fn;
      return set.call(this,action,fn);
    };
  });
  await page.setRequestInterception(true);
  page.on('request',req => {
    const url = new URL(req.url());
    if (url.protocol === 'chrome-extension:') return req.continue();
    const id = url.searchParams.get('bvid');
    const json = data => req.respond({contentType:'application/json',body:JSON.stringify({code:0,data})});
    if (url.pathname === '/x/web-interface/view') {
      views.push(id);
      const episodes = ids.map((bvid,i) => ({bvid,title:'Chapter '+(i+1)}));
      const pages = id === ids[0] ? [{cid:11,part:'One'},{cid:12,part:'Two'}] : [{cid:id === ids[1] ? 21 : 31}];
      return json({bvid:id,title:'Book',owner:{name:'Narrator'},pages,ugc_season:{title:'Book',sections:[{episodes}]}});
    }
    if (url.pathname === '/x/player/playurl') {
      const cid = url.searchParams.get('cid');
      requests.push(cid);
      const root = 'https://cdn.bilivideo.com/'+cid+'/'+requests.length+'/';
      return json({durl:[{url:root+'video'}],dash:{video:[{baseUrl:root+'video'}],audio:[
        {id:30216,bandwidth:64000,baseUrl:root+'low',backup_url:[root+'backup']},
        {id:30280,bandwidth:192000,baseUrl:root+'high'}
      ]}});
    }
    if (url.hostname === 'cdn.bilivideo.com') {
      media.push(url.pathname);
      if (url.pathname.startsWith('/12/11/')) return req.respond({status:403});
      const start = Number(req.headers().range?.match(/bytes=(\d+)/)?.[1] || 0);
      const headers = {'accept-ranges':'bytes','content-range':'bytes '+start+'-'+(bytes.length-1)+'/'+bytes.length};
      return req.respond({status:206,contentType:'audio/mp4',headers,body:bytes.subarray(start)});
    }
    return req.abort();
  });
  const audio = fn => page.$eval('audio',fn);
  const playing = (key,t=0,paused=false) => page.waitForFunction((key,t,paused) => {
    const a = document.querySelector('audio');
    return a.currentSrc.endsWith(key) && a.readyState && a.paused === paused && a.currentTime > t;
  },{polling:100},key,t,paused);
  const finish = () => audio(a => { a.currentTime = a.duration-0.15; });
  const fail = () => audio(a => a.dispatchEvent(new Event('error')));
  const action = (name,opts={}) => page.evaluate((name,opts) => window.handlers[name](opts),name,opts);
  await page.goto('chrome-extension://'+ext.id+'/player.html');
  await page.waitForSelector('#start',{visible:true});
  await page.click('#start');
  await page.type('#link',ids[0]);
  await page.click('dialog .accent');
  await playing('/11/1/high');
  assert.equal(await page.$('video'),null);
  await action('pause');
  await action('seekto',{seekTime:19});
  await page.select('#speed','1.5');
  await page.select('#quality','30216');
  await playing('/11/1/low',18.9,true);
  assert.equal(await audio(a => a.playbackRate),1.5);
  await fail();
  await playing('/11/1/backup',18.9,true);
  await fail(); // all mirrors expired: renew the API response, not the video
  await playing('/11/2/low',18.9,true);
  assert.deepEqual(views,[ids[0]]);
  await action('play');
  await playing('/11/2/low',19.1);
  const blank = await browser.newPage();
  await blank.bringToFront();
  assert(await page.evaluate(() => document.hidden));
  await page.setOfflineMode(true);
  await page.waitForFunction(() => !navigator.onLine,{polling:100});
  await fail();
  await page.waitForFunction(() => document.querySelector('#badge').textContent.includes('断开'),{polling:100});
  await page.setOfflineMode(false);
  await playing('/11/3/low',19.5);
  await page.select('#sleep','more');
  await finish();
  await playing('/12/4/low');
  await finish();
  const asleep = () => page.waitForFunction(() => document.querySelector('audio').paused &&
    document.querySelector('#notice').textContent.includes('定时已到'),{polling:100});
  await asleep();
  assert.deepEqual(requests,['11','11','11','12']);
  assert.deepEqual(views,[ids[0]]);
  await action('nexttrack');
  await playing('/21/5/low');
  assert.deepEqual(views,ids.slice(0,2));
  await page.select('#mode','repeat');
  await finish();
  await playing('/31/6/low');
  await finish();
  await playing('/11/7/low');
  await page.select('#sleep','end');
  await finish();
  await asleep();
  assert.equal(requests.length,7);
  await page.bringToFront();
  await page.evaluate(async ids => {
    const items = [{id:ids[2]},{id:ids[0]}];
    localStorage.playlists = JSON.stringify([{id:'0123456789ab',name:'My list',items}]);
    localStorage.privateMode = 'on';
    localStorage.removeItem('historyList');
    const key = 'handoff:' + (await chrome.tabs.getCurrent()).id;
    const params = new URLSearchParams({id:ids[0],p:2,t:4,list:'oldest:0123456789ab'});
    await chrome.storage.session.set({[key]:{params:params.toString(),expires:Date.now()+30000}});
  },ids);
  await page.reload();
  await playing('/12/8/low',4);
  assert.equal(await page.$eval('#season',e => e.hidden),true);
  await finish();
  await playing('/31/9/low'); // explicit queue, not the second season entry
  await finish();
  await playing('/11/10/low');
  await action('pause');
  assert.equal(await page.evaluate(() => localStorage.historyList),undefined);
  await page.evaluate(async ids => {
    sessionStorage.batch = JSON.stringify(ids.map(id => ({id,p:id === ids[0] ? 2 : 1})));
    const key = 'handoff:' + (await chrome.tabs.getCurrent()).id;
    const params = new URLSearchParams({id:ids[0],p:2,t:7,list:'newest:batch'});
    await chrome.storage.session.set({[key]:{params:params.toString(),expires:Date.now()+30000}});
  },ids);
  await page.reload();
  await playing('/12/12/low',7); // generation 11: real CDN errors before metadata
  assert(media.includes('/12/11/backup'));
  assert.equal(await page.evaluate(() => history.state.list),'newest:batch');
  await page.select('#mode','shuffle');
  await finish();
  await playing('/13/low');
  assert(['21','31'].includes(requests.at(-1)));
  await action('previoustrack');
  await playing('/12/14/low');
  assert(media.every(s => /\/(high|low|backup)$/.test(s)));
  assert.deepEqual(errors,[]);
  console.log('PASS: AAC-only, quality, mirror + URL refresh, background network restore, OS callbacks, sleep, season, named and shuffled batch queues, privacy');
} finally { await browser.close(); }
