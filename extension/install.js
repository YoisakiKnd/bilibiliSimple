import {api, newer} from './updates.js';

const limit = 4 * 1024 * 1024;
const decoder = new TextDecoder('utf-8',{fatal:true});
function check(value,message) {
  if (!value) throw new Error(message);
}

export async function downloadRelease(release) {
  const {id,digest,size} = release;
  check(Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(size) && size > 0 && size <= limit && /^sha256:[0-9a-f]{64}$/.test(digest),
    '发布包缺少有效的 SHA-256 或文件大小异常，请查看发布页。');
  const response = await fetch(api + '/assets/' + id,{
    credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(45000),
    headers:{Accept:'application/octet-stream'}
  });
  check(response.ok && ['https://api.github.com','https://release-assets.githubusercontent.com'].includes(new URL(response.url).origin),
    '无法下载官方安装包。');
  const bytes = await readBytes(response.body,size);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  check('sha256:' + Array.from(hash,b => b.toString(16).padStart(2,'0')).join('') === digest,'安装包校验失败。');
  return bytes;
}

async function readBytes(stream,size) {
  const reader = stream.getReader();
  const out = new Uint8Array(size);
  let offset = 0;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    if (offset + value.length > size) {
      await reader.cancel();
      throw new Error('文件超过声明长度。');
    }
    out.set(value,offset);
    offset += value.length;
  }
  check(offset === size,'文件不完整。');
  return out.buffer;
}

// Only accept the flat release format produced by tools/package.py. Never
// interpret ZIP paths or filesystem attributes, and never execute ZIP content.
export async function unpack(bytes, active, expected) {
  check(newer(expected,active.version) && bytes.byteLength <= limit,'版本或文件大小异常。');
  const view = new DataView(bytes);
  const files = new Map();
  const names = new Set();
  let pos = 0, total = 0;
  while (view.getUint32(pos,true) === 0x04034b50) {
    const flags = view.getUint16(pos+6,true), method = view.getUint16(pos+8,true);
    const length = view.getUint32(pos+18,true), size = view.getUint32(pos+22,true);
    const n = view.getUint16(pos+26,true), extra = view.getUint16(pos+28,true);
    const name = decoder.decode(bytes.slice(pos+30,pos+30+n));
    pos += 30+n+extra;
    total += size;
    check(!flags && [0,8].includes(method) && pos+length <= bytes.byteLength && total <= limit && files.size < 128,'不支持的压缩包格式。');
    check(/^(?:manifest[.]json|README[.]md|[a-zA-Z0-9_-]+[.](?:js|css|html|png|svg))$/.test(name) && !names.has(name.toLowerCase()),'安装包包含未知路径或重复文件。');
    names.add(name.toLowerCase());
    let content = bytes.slice(pos,pos+length);
    pos += length;
    if (method === 8) {
      const stream = new Blob([content]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      content = await readBytes(stream,size);
    }
    check(content.byteLength === size,'文件长度不符。');
    files.set(name,content);
  }
  check(view.getUint32(pos,true) === 0x02014b50 && view.getUint32(bytes.byteLength-22,true) === 0x06054b50 &&
    view.getUint16(bytes.byteLength-12,true) === files.size,'不是完整的轻站安装包。');
  for (const name of ['manifest.json','worker.js','host.js','app.html','app.js','player.html','player.js','upgrade.html','upgrade.js','install.js','updates.js']) {
    check(files.get(name)?.byteLength,'安装包缺少 ' + name);
  }
  const next = JSON.parse(decoder.decode(files.get('manifest.json')));
  check(next.name === active.name && next.version === expected && next.manifest_version === 3,'安装包身份或版本不匹配。');
  check(next.minimum_chrome_version === active.minimum_chrome_version,'Chrome 版本要求有变化，请查看发布页后手动升级。');
  for (const key of ['permissions','host_permissions','optional_permissions','optional_host_permissions']) {
    check((next[key] || []).every(p => active[key]?.includes(p)),'新版本需要额外权限，请查看发布页后手动升级。');
  }
  for (const key of ['key','update_url','externally_connectable','content_security_policy','content_scripts','web_accessible_resources']) {
    check(JSON.stringify(active[key]) === JSON.stringify(next[key]),'扩展安全配置有变化，请手动升级。');
  }
  return files;
}

async function write(dir,name,data) {
  const handle = await dir.getFileHandle(name,{create:true});
  const stream = await handle.createWritable();
  try { await stream.write(data); await stream.close(); }
  catch (e) { await stream.abort().catch(()=>{}); throw e; }
}

// Match the live unpacked folder, not just another copy of the same release.
export async function verifyDirectory(dir,active) {
  const file = await (await dir.getFileHandle('manifest.json')).getFile();
  check(file.size < 100000,'请选择已加载的轻站扩展目录。');
  const disk = JSON.parse(await file.text());
  check(disk.name === active.name && disk.version === active.version && disk.manifest_version === 3,
    '请选择当前正在使用的轻站目录，版本必须一致。');
  const name = 'light-probe-' + crypto.randomUUID() + '.txt';
  const token = crypto.randomUUID();
  try {
    await write(dir,name,token);
    const r = await fetch(chrome.runtime.getURL(name),{cache:'no-store'}).catch(()=>null);
    check(r?.ok && await r.text() === token,'这不是 Chrome 正在使用的目录，请重新选择。');
  } finally { await dir.removeEntry(name).catch(()=>{}); }
  return disk;
}

export async function install(dir,files) {
  // Snapshot all replaced files before writing, then commit manifest last.
  const previous = new Map();
  let total = 0;
  const names = [...files.keys()].filter(name=>name !== 'manifest.json').concat('manifest.json');
  for (const name of names) {
    try {
      const file = await (await dir.getFileHandle(name)).getFile();
      total += file.size;
      check(total <= limit,'本地文件体积异常，停止更新。');
      previous.set(name,await file.arrayBuffer());
    } catch (e) {
      if (e.name !== 'NotFoundError') throw e;
      previous.set(name,null);
    }
  }
  const changed = [];
  try {
    for (const name of names) {
      if (previous.get(name) === null) changed.push(name);
      await write(dir,name,files.get(name));
      if (previous.get(name) !== null) changed.push(name);
    }
  } catch (e) {
    let failed = false;
    for (const name of changed.reverse()) {
      try {
        const old = previous.get(name);
        if (old) await write(dir,name,old);
        else await dir.removeEntry(name);
      } catch (err) { if (err.name !== 'NotFoundError') failed = true; }
    }
    if (failed) throw new Error('写入中断，未能完整恢复，请从发布页手动覆盖安装。');
    throw new Error('写入失败，已撤回本次改动。' + e.message);
  }
}
