// Isolated Chrome profile: native pickers and their permission prompts require
// a human. Use a real origin-private FileSystemDirectoryHandle as the target.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,cpSync,readFileSync,writeFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const src = fileURLToPath(new URL('../extension/',import.meta.url));
const bytes = execFileSync('python3',['-c',[
  'import io, zipfile, pathlib, sys',
  'buf = io.BytesIO()',
  'with zipfile.ZipFile(buf,"w",zipfile.ZIP_DEFLATED) as archive:',
  '    for p in pathlib.Path(sys.argv[1]).iterdir():',
  '        if p.is_file() and not p.name.startswith("."): archive.write(p,p.name)',
  'sys.stdout.buffer.write(buf.getvalue())'
].join('\n'),src]);
const current = JSON.parse(readFileSync(src+'manifest.json','utf8'));
const old = {...current,version:'0.5.9'};
const name = 'Bilibili-Simple-'+current.version+'.zip';
const metadata = {tag_name:'v'+current.version,assets:[{
  name,state:'uploaded',id:17,size:bytes.length,digest:'sha256:'+createHash('sha256').update(bytes).digest('hex'),
  browser_download_url:'https://github.com/YoisakiKnd/bilibiliSimple/releases/download/v'+current.version+'/'+name
}]};
const dir = realpathSync(mkdtempSync(join(tmpdir(),'light-install-')));
const browser = await puppeteer.launch({executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  pipe:true,headless:true,enableExtensions:true,args:['--mute-audio']});
try {
  cpSync(src,dir,{recursive:true});
  writeFileSync(join(dir,'manifest.json'),JSON.stringify(old));
  const ext = await browser.installExtension(dir);
  const [p] = await browser.pages();
  p.setDefaultTimeout(5000);
  p.on('pageerror',e=>console.log('error',e.message));
  await p.setRequestInterception(true);
  p.on('request',req=>{
    if (!req.url().startsWith('https://api.github.com/')) return req.continue();
    const archive = req.url().endsWith('/assets/17');
    return req.respond({contentType:archive?'application/octet-stream':'application/json',headers:{'access-control-allow-origin':'*'},
      body:archive ? bytes : JSON.stringify(metadata)});
  });
  await p.goto('chrome-extension://' + ext.id + '/upgrade.html');
  await p.waitForSelector('#choose',{visible:true});
  // Verify archive policy using the actual release layout before any writes.
  const checks = await p.evaluate(async ({payload,old,next}) => {
    const {unpack} = await import('./install.js');
    const bytes = Uint8Array.from(atob(payload),c=>c.charCodeAt(0));
    const result = [];
    async function reject(data,manifest) {
      try { await unpack(data.buffer,manifest,next); result.push('unexpected success'); }
      catch (e) { result.push(e.message); }
    }
    await reject(bytes,{...old,host_permissions:[]});
    await reject(bytes,{...old,name:'other extension'});
    const unsafe = bytes.slice();
    unsafe.set([46,46,47],30);
    await reject(unsafe,old);
    await reject(bytes.slice(0,-5),old);
    return result;
  },{payload:bytes.toString('base64'),old,next:current.version});
  assert.match(checks[0],/额外权限/);
  assert.match(checks[1],/身份/);
  assert.match(checks[2],/路径/);
  assert.match(checks[3],/完整/);
  const setup = async old => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('light',{create:true});
    const stream = await (await folder.getFileHandle('manifest.json',{create:true})).createWritable();
    await stream.write(JSON.stringify(old));
    await stream.close();
    window.showDirectoryPicker = async () => folder;
    const fetchLocal = window.fetch;
    window.fetch = async (url,...args) => {
      if (String(url).startsWith(chrome.runtime.getURL('light-probe-'))) {
        const file = await folder.getFileHandle(new URL(url).pathname.slice(1));
        return new Response(await file.getFile());
      }
      return fetchLocal(url,...args);
    };
    chrome.permissions.contains = async () => false;
    chrome.permissions.request = async () => window.allowed;
    chrome.runtime.reload = () => {window.didReload=true;};
    window.versionOnDisk=async()=>JSON.parse(await (await (await folder.getFileHandle('manifest.json')).getFile()).text()).version;
  };
  await p.evaluate(setup,old);
  const expectButton = async id => {
    await p.waitForFunction(id=>!document.getElementById(id).hidden || document.querySelector('#status.error'),{},id);
    assert(!await p.$('#status.error'),await p.$eval('#status',el=>el.textContent));
  };
  await p.click('#choose');
  await expectButton('apply');
  await p.reload();
  await p.evaluate(setup,old);
  await expectButton('apply');
  await p.click('#apply');
  await p.waitForSelector('#status.error');
  assert.match(await p.$eval('#status',el=>el.textContent),/未授权/);
  await p.evaluate(()=>{window.allowed=true;});
  bytes[0] ^= 1;
  await p.click('#apply');
  await p.waitForFunction(()=>document.querySelector('#status.error')?.textContent.includes('校验失败'));
  bytes[0] ^= 1;
  assert.equal(await p.evaluate(()=>window.versionOnDisk()),old.version);
  await p.click('#apply');
  await p.waitForFunction(()=>window.didReload);
  assert(!await p.$('#status.error'),await p.$eval('#status',el=>el.textContent));
  assert.equal(await p.evaluate(()=>window.versionOnDisk()),current.version);
  const rollback = await p.evaluate(async () => {
    const {install} = await import('./install.js');
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('rollback',{create:true});
    const file = await dir.getFileHandle('app.js',{create:true});
    const stream = await file.createWritable();
    await stream.write('old');
    await stream.close();
    const target = {
      removeEntry:n=>dir.removeEntry(n),
      getFileHandle(n,opts) {
        if (n === 'manifest.json' && opts?.create) throw new Error('disk full');
        return dir.getFileHandle(n,opts);
      }
    };
    const files = new Map([['manifest.json','new'],['app.js','changed'],['new.js','created']]);
    const error = await install(target,files).catch(e=>e.message);
    return [error,await (await file.getFile()).text(),await dir.getFileHandle('new.js').then(()=>true,()=>false)];
  });
  assert.match(rollback[0],/已撤回/);
  assert.deepEqual(rollback.slice(1),['old',false]);
  console.log('PASS: private update UI, remembered handle, SHA-256, unpack, explicit install and file writes');
} finally {await browser.close();rmSync(dir,{recursive:true,force:true})}
