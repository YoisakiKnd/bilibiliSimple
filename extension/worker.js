import {routes} from './routes.js';

async function syncRules() {
  const {takeover = {}} = await chrome.storage.local.get('takeover');
  const scripts = Object.entries(routes).map(([key, matches]) => ({
    id: 'light-' + key, matches, runAt:'document_start', persistAcrossSessions:true,
    js: takeover[key] === false ? ['manual.js', 'host.js'] : ['host.js']
  }));
  const registered = new Set((await chrome.scripting.getRegisteredContentScripts()).map(s => s.id));
  const add = scripts.filter(s => !registered.has(s.id));
  const update = scripts.filter(s => registered.has(s.id));
  if (add.length) await chrome.scripting.registerContentScripts(add);
  if (update.length) await chrome.scripting.updateContentScripts(update);
  // Remove 0.3's persistent redirects on upgrade. Only CDN/API headers remain.
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1, 2, 10, 11, 12],
    addRules: [{
      id: 1,
      condition: {
        initiatorDomains: [chrome.runtime.id],
        requestDomains: ['api.bilibili.com', 'hdslb.com', 'bilivideo.com', 'bilivideo.cn', 'bilivideo.net'],
        resourceTypes: ['xmlhttprequest', 'media', 'image']
      },
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'Referer', operation: 'set', value: 'https://www.bilibili.com/' }]
      }
    }]
  });
}
chrome.runtime.onInstalled.addListener(async () => {
  await syncRules();
  // A manual reload invalidates the old frame. Restore only the exact
  // settings tab which requested the reload, never arbitrary media tabs.
  const {updateTab} = await chrome.storage.local.get('updateTab');
  if (!updateTab) return;
  await chrome.storage.local.remove('updateTab');
  if (Date.now() >= updateTab.expires) return;
  const tab = await chrome.tabs.get(updateTab.id).catch(() => null);
  if (tab?.url === 'https://www.bilibili.com/#settings' || tab?.url === chrome.runtime.getURL('app.html#settings')) {
    await chrome.tabs.reload(tab.id).catch(() => {});
  }
});
chrome.runtime.onStartup.addListener(syncRules);
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message !== 'apply-routes' || sender.id !== chrome.runtime.id) return;
  syncRules().then(() => respond(true), () => respond(false));
  return true;
});

chrome.action.onClicked.addListener(async tab => {
  const handled = await chrome.tabs.sendMessage(tab.id, 'light-settings', {frameId:0}).catch(() => false);
  if (handled) return;
  const url = new URL(tab.url || 'about:blank');
  const id = url.pathname.match(/^\/video\/(BV[\da-zA-Z]{10}|av\d+)\/?$/i)?.[1];
  const {modules = {}} = await chrome.storage.local.get('modules');
  if (url.origin === 'https://live.bilibili.com' && modules.live !== false) {
    const room = url.pathname.match(/^\/(?:blanc\/)?([1-9]\d{0,11})\/?$/)?.[1];
    await chrome.tabs.update(tab.id,{url:'https://www.bilibili.com/#live' + (room ? '?room='+room : '')});
    return;
  }
  if (url.origin !== 'https://www.bilibili.com' || !id || modules.listen === false) {
    await chrome.tabs.create({url:'https://www.bilibili.com/#home'});
    return;
  }
  const params = new URLSearchParams();
  params.set('id', id);
  params.set('p', url.searchParams.get('p') || '1');
  const [snapshot] = await chrome.scripting.executeScript({
    target: {tabId: tab.id},
    func: () => {
      // Preloaded parts and preview cards can insert other videos before the player.
      const candidates = [...document.querySelectorAll('video')].filter(v => v.readyState && !v.ended);
      const rank = v => (v.closest('.bpx-player-video-wrap, #bilibili-player') ? 4 : 0)
        + (v.paused ? 0 : 2) + (v.clientWidth ? 1 : 0);
      const v = candidates.sort((a, b) => rank(b) - rank(a))[0];
      if (!v) return null;
      return {t: v.currentTime, volume: v.muted ? 0 : v.volume, rate: v.playbackRate};
    }
  }).catch(() => []);
  if (snapshot?.result) {
    for (const [key, value] of Object.entries(snapshot.result)) params.set(key, value);
  } else if (url.searchParams.has('t')) params.set('t', url.searchParams.get('t'));
  // Keep the original player's position and volume out of the public URL.
  const key = 'handoff:' + tab.id;
  await chrome.storage.session.set({[key]: {params: params.toString(), expires: Date.now() + 30000}});
  // Force a fresh document even when the normal video page is opted out.
  const player = new URL('https://www.bilibili.com/video/' + id + '/');
  player.searchParams.set('p', params.get('p'));
  player.searchParams.set('bs_audio', '1');
  player.hash = 'listen';
  await chrome.scripting.executeScript({
    target: {tabId: tab.id}, args: [player.href, url.href],
    func: (target, original) => {
      if (location.href === original) location.replace(target);
    }
  });
});
