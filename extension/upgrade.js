import {latestRelease, newer, stagedVersion} from './updates.js';
import {downloadRelease, unpack, verifyDirectory, install} from './install.js';

// Only this private, user-opened extension tab uses File System Access.
// Never receive directory names, downloads or update commands from a site.
const $ = id => document.getElementById(id);
const active = chrome.runtime.getManifest();
const origins = ['https://api.github.com/*','https://release-assets.githubusercontent.com/*'];
const mode = {mode:'readwrite'};
let release, directory;

// FileSystemDirectoryHandle is structured-cloneable, but not JSON serializable.
function directoryStore(handle) {
  return new Promise((resolve,reject) => {
    const open = indexedDB.open('light-updater',1);
    open.onupgradeneeded = () => open.result.createObjectStore('local');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('local',handle === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('local');
      const request = handle === undefined ? store.get('directory') : handle ? store.put(handle,'directory') : store.delete('directory');
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}
function report(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error',error);
}
function action(id, run) {
  $(id).onclick = async () => {
    const controls = document.querySelectorAll('button');
    for (const b of controls) b.disabled = true;
    try { await run(); }
    catch (e) {
      const message = e.name === 'AbortError' ? '已取消。' : e.name === 'NotFoundError' ? '未找到轻站文件，请重新选择已加载的目录。' : e.message;
      report(message || '更新未完成，请重试。',true);
    } finally { for (const b of controls) b.disabled = false; }
  };
}
function showFolder() {
  $('folder').textContent = directory?.name || '';
  $('forget').hidden = !directory;
  $('choose').textContent = directory ? '更换目录' : '选择安装目录';
  $('apply').hidden = !directory || !release;
}
async function start() {
  if (window !== top || (await chrome.management.getSelf()).installType !== 'development' || !window.showDirectoryPicker) {
    $('version').textContent = '轻站 v' + active.version;
    report('此安装方式不支持目录更新，请使用 Chrome 的扩展管理功能。');
    return;
  }
  if (await stagedVersion()) {
    $('version').textContent = '新版文件已就绪';
    report('请回到轻站设置，点「检查更新」再确认重新加载。');
    return;
  }
  const latest = await latestRelease();
  $('version').textContent = '当前版本 v' + active.version;
  if (newer(latest.value,active.version)) release = latest;
  $('summary').textContent = release
    ? '发现 v' + release.value + '。更新会下载并校验 GitHub 发布包，覆盖同名文件并重新加载轻站。播放会中断，请先暂停。'
    : '当前已是最新版本。可提前选择目录，方便下次更新。';
  directory = await directoryStore();
  $('local').hidden = false;
  showFolder();
  action('choose',async () => {
    const chosen = await window.showDirectoryPicker({id:'light-install',...mode});
    report('正在核对目录…');
    await verifyDirectory(chosen,active);
    await directoryStore(chosen);
    directory = chosen;
    showFolder();
    report('目录已验证。');
  });
  action('forget',async () => {
    await directoryStore(null);
    directory = null;
    showFolder();
    report('已移除保存的目录。');
  });
  action('apply',async () => {
    if (!directory || !release) return;
    // Permission prompts need a fresh gesture. A returning user with both
    // grants can go straight from this click through verification to reload.
    if (!await chrome.permissions.contains({origins})) {
      if (!await chrome.permissions.request({origins})) throw new Error('未授权下载，未修改文件。');
      if (await directory.queryPermission(mode) !== 'granted') {
        report('已授权下载，请再点一次更新以确认目录读写权限。');
        return;
      }
    }
    if (await directory.requestPermission(mode) !== 'granted') throw new Error('请授权轻站读写所选目录。');
    await navigator.locks.request('light-install',{ifAvailable:true},async lock => {
      if (!lock) throw new Error('另一个标签页正在更新。');
      if (await stagedVersion()) throw new Error('已检测到其他更新，请先重新加载。');
      report('正在下载并校验 v' + release.value + '…');
      const bytes = await downloadRelease(release);
      const disk = await verifyDirectory(directory,active);
      const files = await unpack(bytes,disk,release.value);
      const tab = await chrome.tabs.getCurrent();
      report('正在安装，请勿关闭此页…');
      const prevent = e => { e.preventDefault(); e.returnValue = ''; };
      window.addEventListener('beforeunload',prevent);
      try { await install(directory,files); }
      finally { window.removeEventListener('beforeunload',prevent); }
      report('文件已更新，正在重新加载…');
      if (tab.openerTabId != null) {
        await chrome.storage.local.set({updateTab:{id:tab.openerTabId,expires:Date.now()+60000}}).catch(()=>{});
      }
      chrome.runtime.reload();
    });
  });
}
$('retry').onclick = () => location.reload();
start().catch(e => {
  $('version').textContent = '轻站 v' + active.version;
  $('retry').hidden = false;
  report('检查失败：' + e.message,true);
});
