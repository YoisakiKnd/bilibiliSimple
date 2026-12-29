// Runs in an ephemeral browser profile. Never attaches to the user's Chrome.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, pipe: true, enableExtensions: true, args: ['--mute-audio'],
  ignoreDefaultArgs: ['--disable-back-forward-cache', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
});
try {
  const action = await browser.installExtension(fileURLToPath(new URL('../extension/', import.meta.url)));
  const id = action.id;
  const [page] = await browser.pages();
  const blank = await browser.newPage();
  const cdp = await browser.target().createCDPSession();
  const snapshot = async () => {
    const {processInfo} = await cdp.send('SystemInfo.getProcessInfo');
    const renderers = processInfo.filter(p => p.type === 'renderer');
    const cpu = renderers.reduce((sum, p) => sum + p.cpuTime, 0);
    // RSS includes shared pages. Compare only inside the same isolated test browser.
    const rows = process.platform === 'win32' ? null : execFileSync('ps',
      ['-o', 'pid=,rss=,time=', '-p', renderers.map(p => p.id).join(',')], {encoding: 'utf8'});
    if (process.env.DEBUG_RSS) console.log(rows);
    const rss = rows && rows.trim().split('\n').reduce((sum, line) =>
      sum + Number(line.trim().split(/\s+/)[1]), 0) / 1024;
    return {cpu, rss, pids: renderers.map(p => p.id).sort().join(',')};
  };
  async function measure(name, frame = page) {
    await blank.bringToFront();
    await wait(4000);
    const position = () => frame.evaluate(() => [...document.querySelectorAll('video,audio')]
      .find(v => !v.paused && v.readyState)?.currentTime);
    assert(await page.evaluate(() => document.hidden));
    const startTime = await position();
    const before = await snapshot();
    await wait(20000);
    const after = await snapshot();
    const stopTime = await position();
    assert(stopTime > startTime + 17, 'background playback stalled');
    console.log(name, {startTime, stopTime,
      rendererRssMiB: after.rss, rendererCpuSeconds: before.pids === after.pids ? after.cpu - before.cpu : 'processes changed'});
    await page.bringToFront();
    return stopTime;
  }
  await page.bringToFront();
  await page.goto('https://www.bilibili.com/video/BV1qW4y1a7fU/?p=2&t=60&bs_original=1', {waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
  await wait(4000); // Let the site's own saved volume preference settle first.
  await page.evaluate(async () => {
    const video = document.querySelector('video');
    video.muted = false;
    video.volume = 0.25;
    await video.play();
  });
  const stopTime = await measure('Original');
  const originalVolume = await page.$$eval('video', videos => {
    const v = videos.find(media => !media.paused && media.readyState);
    return v.muted ? 0 : v.volume;
  });
  await action.triggerAction(page);
  async function waitPlayer() {
    const frame = await page.waitForFrame(f => f.url().startsWith('chrome-extension://' + id + '/player.html'));
    await frame.waitForFunction(() => document.querySelector('audio')?.readyState >= 2);
    if (await frame.$eval('audio', a => a.paused)) await frame.click('#play');
    await frame.waitForFunction(() => document.querySelector('audio')?.paused === false);
    return frame;
  }
  let player = await waitPlayer();
  assert.equal(page.url(), 'https://www.bilibili.com/video/BV1qW4y1a7fU/?p=2#listen');
  const [time, volume] = await player.evaluate(() => {
    const a = document.querySelector('audio');
    return [a.currentTime, a.volume];
  });
  console.log('Handoff', {stopTime, time, originalVolume, volume});
  assert(Math.abs(time - stopTime) < 3 && volume === originalVolume, 'position / volume was not transferred');
  await measure('Audio',player);
  const requests = await player.evaluate(() => performance.getEntriesByType('resource')
    .filter(r => r.name.startsWith('https:')).map(r => r.initiatorType));
  assert(requests.includes('audio') && requests.every(t => ['fetch', 'audio'].includes(t)));
  assert.equal(await player.$('video'), null);
  await player.evaluate(() => {const a = document.querySelector('audio'); a.currentTime = a.duration - 1;});
  await player.waitForFunction(() => document.querySelector('#parts').value === '3' && document.querySelector('audio').currentTime > 0);
  await player.click('#forward');
  await player.click('#play');
  await page.reload({waitUntil:'domcontentloaded'});
  player = await waitPlayer();
  await player.waitForFunction(() => document.querySelector('audio').currentTime >= 15);
  await player.evaluate(() => {
    const timer = document.querySelector('#sleep');
    timer.add(new Option('short test', '0.02'));
    timer.value = '0.02';
    timer.dispatchEvent(new Event('change'));
  });
  await blank.bringToFront();
  await wait(3500);
  assert(await player.evaluate(() => document.querySelector('audio').paused && document.querySelector('#notice').textContent.includes('定时已到')));
  console.log('PASS: toolbar, background audio, next part, seek, resume, sleep');
} finally {
  const child = browser.process();
  await browser.close();
  // On macOS, Crashpad can inherit Chrome's stderr and keep Node's pipe open.
  if (child?.exitCode === 0) child.stderr?.destroy();
}
