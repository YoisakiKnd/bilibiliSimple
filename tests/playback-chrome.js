// Offline Chromium decode, real independent SIDX timelines. No account or
// network access; only generated colour frames and silent AAC are used.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const dir = mkdtempSync(join(tmpdir(),'playback-'));
const media = {};
try {
  for (const kind of ['video','audio','mp4']) {
    const inputs = [];
    if (kind !== 'audio') inputs.push('-f','lavfi','-i','color=c=teal:s=320x180:r=10');
    if (kind !== 'video') inputs.push('-f','lavfi','-i','anullsrc=r=48000:cl=mono');
    const flags = kind === 'mp4' ? '+faststart' : '+dash+global_sidx+frag_keyframe+empty_moov+default_base_moof';
    const path = join(dir,kind+'.mp4');
    execFileSync('ffmpeg',['-v','error',...inputs,'-t','90','-c:v','libx264','-g','20','-bf','0',
      '-c:a','aac','-movflags',flags,'-frag_duration','2000000',path]);
    media[kind] = readFileSync(path);
  }
} finally { rmSync(dir,{recursive:true,force:true}); }

let version = 0, expire = -1, broken = false, restricted = false, held;
const first = 'BV0000000001', second = 'BV0000000002';
const cdn = 'https://test.bilivideo.com/';
const mcdn = 'https://xy61x164x142x107xy.mcdn.bilivideo.cn:8082/';
const solseed = 'https://upos-lcdn-cqgl01.solseed.cn/';
const edge = 'https://b-baaa4h930.edge.mountaintoys.cn:4483/';
let route = cdn;
const mirrors = [];
function track(kind,id,bandwidth) {
  const b = media[kind];
  const i = b.indexOf('sidx')-4;
  assert(i > 0);
  const url = route+kind+'/'+id+'?v='+version;
  return {id,bandwidth,base_url:url,backup_url:[url+'&backup=1'],
    codecs:kind === 'audio' ? 'mp4a.40.2' : 'avc1.'+b.toString('hex',b.indexOf('avcC')+5,b.indexOf('avcC')+8),
    segment_base:{initialization:'0-'+(i-1),index_range:i+'-'+(i+b.readUInt32BE(i)-1)}};
}
const browser = await puppeteer.launch({headless:true,pipe:true,enableExtensions:true,
  executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--mute-audio','--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--autoplay-policy=no-user-gesture-required']});
try {
  const ext = await browser.installExtension(fileURLToPath(new URL('../extension/',import.meta.url)));
  const [p] = await browser.pages();
  await p.setViewport({width:1440,height:930});
  p.setDefaultTimeout(7000);
  const errors = [], reads = [];
  p.on('pageerror',e=>errors.push(e.message));
  await p.evaluateOnNewDocument(()=>{
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
    window.blobs = new Set();
    URL.createObjectURL = object => { const url = create(object); blobs.add(url); return url; };
    URL.revokeObjectURL = url => { blobs.delete(url); revoke(url); };
    localStorage.privateMode = 'on';
  });
  await p.setRequestInterception(true);
  p.on('request',req=>{
    const u = new URL(req.url()), q = u.searchParams;
    if (['chrome-extension:','blob:','data:'].includes(u.protocol)) return req.continue();
    if (req.method() !== 'GET') { errors.push(req.method()); return req.abort(); }
    const json = data=>req.respond({contentType:'application/json',body:JSON.stringify({code:0,data})});
    const id = q.get('bvid');
    reads.push(u.pathname+u.search);
    if (u.pathname.endsWith('/seg.so')) return req.respond({status:503});
    if (u.pathname.endsWith('/list.so')) {
      const rows = Array.from({length:90},(_,i)=>'<d p="'+i+',1,25,16777215">第'+i+'秒</d>');
      return req.respond({contentType:'text/xml',body:'<i>'+rows.join('')+'</i>'});
    }
    if (u.pathname.endsWith('/view')) {
      const pages = id === first ? [{cid:1,part:'第一集'},{cid:2,part:'第二集'}] : [{cid:3,part:'第三集'}];
      const episodes = [{bvid:first},{bvid:first},{bvid:second}];
      return json({aid:1,bvid:id,pages,title:'合成测试',owner:{name:'测试',mid:2},stat:{view:1},pubdate:1,
        ugc_season:{title:'合集',sections:[{episodes}]}});
    }
    if (u.pathname.endsWith('/playurl')) {
      version++;
      if (restricted) return req.respond({status:412});
      if (q.get('fnval') === '1') return json({format:'mp4',quality:64,durl:[{url:route+'mp4'}]});
      return json({accept_quality:[120,80,64],dash:{video:[track('video',80,200000),track('video',64,100000)],
        audio:[track('audio',30280,192000),track('audio',30216,64000)]}});
    }
    if (u.hostname === 'api.bilibili.com') return json({});
    if (u.origin+'/' !== cdn) {
      mirrors.push([u.origin+'/',req.resourceType()]);
      if (u.origin+'/' === edge || u.origin+'/' !== route) return req.abort('blockedbyclient');
    }
    const kind = u.pathname.split('/')[1], b = media[kind];
    if (kind === 'video' && q.get('v') === String(expire)) return req.respond({status:403});
    if (kind === 'video' && !q.get('backup')) return req.respond({status:503});
    if (kind === 'audio' && broken) return req.respond({status:200,body:'no range support'});
    if (kind === 'audio' && held === true) { held = req; return; }
    const [,a,z] = req.headers().range.match(/^bytes=(\d+)-(\d*)$/);
    const end = Number(z || b.length-1);
    return req.respond({status:206,contentType:kind === 'audio' ? 'audio/mp4' : 'video/mp4',body:b.subarray(+a,end+1),
      headers:{'content-range':'bytes '+a+'-'+end+'/'+b.length,'accept-ranges':'bytes','cache-control':'no-store'}});
  });
  const playing = () => p.waitForFunction(()=>{
    const v = document.querySelector('video');
    return v?.currentSrc.startsWith('blob:') && !v.paused && !v.seeking && v.getVideoPlaybackQuality().totalVideoFrames > 2;
  });
  const seek = async t => {
    await p.$eval('video',(v,t)=>{v.currentTime=t;},t);
    await p.waitForFunction(t=>{const v=document.querySelector('video');return !v.seeking && v.readyState>=2 && Math.abs(v.currentTime-t)<1;},{},t);
  };
  const switchPaused = async (action,expected) => {
    const [old,pos] = await p.$eval('video',v=>[v.currentSrc,v.currentTime]);
    await action();
    await p.waitForFunction(old=>{const v=document.querySelector('video');return v.currentSrc && old!==v.currentSrc && !v.seeking && v.readyState>=2;},{},old);
    assert(await p.$eval('video',(v,pos)=>v.paused && Math.abs(v.currentTime-pos)<0.25 && v.playbackRate===1.5,expected ?? pos));
  };
  try {
    await p.goto('chrome-extension://'+ext.id+'/app.html#watch?id='+first+'&t=21');
    await playing();
    assert(await p.$eval('video',v=>v.currentTime>=21 && v.webkitAudioDecodedByteCount>0));
    assert.deepEqual(await p.$$eval('.watch-quality option',opts=>opts.map(o=>o.value)),['80','64']);
    await p.click('.dm-config');
    await p.waitForSelector('.dm-options',{visible:true});
    await p.$eval('.dm-options input[type=range]',s=>{s.value='50';s.dispatchEvent(new Event('change',{bubbles:true}));});
    for (const width of [390,1104,1280,1440]) {
      await p.setViewport({width,height:930});
      assert(await p.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
    }
    assert(!reads.some(u=>u.includes('/dm/')));
    await p.click('.dm-config');
    await p.click('.dm-toggle');
    await p.waitForSelector('.dm-layer span');
    assert.equal(await p.$eval('.dm-layer',s=>s.style.opacity),'0.5');
    await p.evaluate(()=>{window.oldCues = document.querySelector('.dm-layer').getAnimations({subtree:true});});
    await p.select('.watch-quality','80');
    await playing();
    assert(await p.evaluate(()=>oldCues.length && oldCues.every(a=>a.playState==='idle')));
    await p.waitForSelector('.dm-layer span');
    await p.click('.dm-toggle');
    assert.equal(await p.$('.dm-layer span'),null);
    await p.click('.stage-wide');
    assert(await p.$('.watch-layout.wide'));
    await p.click('.stage-wide');
    await p.click('.stage-web');
    assert(await p.$eval('.stage',s=>s.clientWidth===innerWidth && s.clientHeight===innerHeight));
    await p.keyboard.press('Escape');
    assert.equal(await p.$('.web-full'),null);
    await p.$eval('video',v=>v.pause());
    await p.focus('video');
    const before = await p.$eval('video',v=>v.currentTime);
    await p.keyboard.press('ArrowRight');
    assert(await p.$eval('video',(v,t)=>Math.abs(v.currentTime-t-5)<0.25,before));
    await p.keyboard.press('m');
    assert(await p.$eval('video',v=>v.muted));
    await p.focus('.parts-heading input');
    await p.keyboard.type('dfwm');
    assert.equal(await p.$('.expanded,.web-full,.dm-toggle[aria-pressed=true]'),null);
    await seek(76);
    await p.$eval('video',v=>{v.currentTime=13;v.currentTime=82;});
    await seek(9);
    const requests = reads.length;
    await wait(450);
    assert.equal(reads.length,requests,'no polling when paused');
    await p.select('.watch-speed','1.5');
    await switchPaused(()=>p.select('.watch-quality','64'));
    await p.click('.play-config');
    await switchPaused(()=>p.select('.watch-audio','30216'));
    assert(reads.some(s=>s.startsWith('/audio/30216')));
    await switchPaused(()=>p.click('.watch-reconnect'));
    assert.equal(await p.evaluate(()=>blobs.size),1);
    expire = version;
    await switchPaused(()=>p.$eval('video',v=>{v.currentTime=47;}),47);
    assert.equal(version,expire+1,'one signed URL refresh');
    await p.$eval('video',v=>v.play());
    await playing();
    await p.waitForFunction(()=>{const v=document.querySelector('video');return v.buffered.length && v.buffered.end(0)>v.currentTime+14;});
    assert(await p.$eval('video',v=>v.buffered.end(0)-v.currentTime<22));
    await p.select('.watch-sleep','end');
    await seek(89.5);
    await p.waitForFunction(()=>document.querySelector('video').ended);
    assert.equal(await p.$eval('.watch-sleep',s=>s.value),'0');
    await p.select('.watch-sleep','15');
    await p.select('.watch-mode','loop');
    await p.$eval('video',v=>{v.currentTime=89.5;return v.play();});
    await p.waitForFunction(()=>{const v=document.querySelector('video');return !v.paused && v.currentTime<2 && !v.seeking;});
    await p.select('.watch-mode','next');
    await seek(89.5);
    await p.waitForFunction(()=>document.querySelector('.parts')?.value==='2');
    await playing();
    assert.equal(await p.$eval('.watch-sleep',s=>s.value),'15');
    await seek(89.5);
    await p.waitForFunction(id=>location.hash.includes(id),{},second);
    await playing();
    await p.click('.play-config');
    await p.$eval('video',v=>v.pause());
    await seek(37);
    broken = true;
    await switchPaused(()=>p.click('.watch-reconnect'));
    assert(await p.$eval('video',v=>v.currentSrc.endsWith('/mp4')));
    broken = false;
    // A real playurl shape: all DASH addresses require other host access,
    // but the returned single MP4 is playable by the native element.
    route = solseed;
    await switchPaused(()=>p.click('.watch-reconnect'));
    assert(await p.$eval('video',(v,cdn)=>v.currentSrc===cdn+'mp4',solseed));
    assert(mirrors.length && mirrors.every(([origin,type])=>origin===solseed && type==='media'));
    route = mcdn;
    await switchPaused(()=>p.click('.watch-reconnect'));
    assert(await p.$eval('video',v=>v.currentSrc.startsWith('blob:')));
    assert(mirrors.some(([origin,type])=>origin===mcdn && type==='fetch'));
    route = 'https://upos-lcdn-cqgl01.solseed.cn.invalid/';
    await p.click('.watch-reconnect');
    await p.waitForSelector('.video-retry');
    assert.match(await p.$eval('.notice',n=>n.textContent),/地址/);
    assert(!mirrors.some(([origin])=>origin===route));
    route = edge;
    await p.click('.video-retry');
    await p.waitForSelector('.video-retry');
    assert.match(await p.$eval('.notice',n=>n.textContent),/线路/);
    assert.deepEqual(mirrors.filter(([origin])=>origin===edge),[[edge,'media']]);
    route = cdn;
    restricted = true;
    const beforeRestriction = version;
    await p.click('.watch-reconnect');
    await p.waitForSelector('.video-retry');
    assert.equal(version,beforeRestriction+1,'a refused API request must not trigger automatic retries');
    restricted = false;
    held = true;
    await p.click('.video-retry');
    await p.waitForFunction(()=>blobs.size===1);
    for (let i=0;held===true && i<80;i++) await wait(25);
    assert.notEqual(held,true);
    await p.evaluate(()=>{location.hash='#queue';});
    await p.waitForFunction(()=>!blobs.size && !document.querySelector('video'));
    await held.abort().catch(()=>{});
    await wait(250);
    assert.equal(await p.evaluate(()=>localStorage.recent),undefined);
    assert.deepEqual(errors,[]);
    console.log('PASS: DASH A/V, seeking, pause, quality, audio, backup and expiry, MP4 fallback, sleep, loop, season, shortcuts, privacy, cleanup');
  } catch (error) {
    console.error(await p.evaluate(()=>{
      const v=document.querySelector('video');
      return [v?.currentSrc,v?.currentTime,v?.duration,v?.readyState,v?.error?.message,document.querySelector('.notice')?.textContent];
    }),reads.slice(-8),errors);
    throw error;
  }
} finally { await browser.close(); }
