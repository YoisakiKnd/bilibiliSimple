import {publicUrl, route} from './catalog.js';

const parentOrigin = location.ancestorOrigins[0];
export const embedded = window !== top;
let manualHome = false;

// Only communicate with our own top-level content script. Do not run the
// extension UI in an arbitrary iframe on a native site page.
if (embedded) {
  const tab = await chrome.tabs.getCurrent();
  const host = await chrome.tabs.sendMessage(tab.id, 'light-host', {frameId:0}).catch(() => null);
  if (!host || location.ancestorOrigins.length !== 1) throw new Error('无效的轻站入口');
  manualHome = host.manualHome;
  // The host recreates the frame on Back/Forward. Restore just the last
  // public listing, without exposing cards to the site's history.state.
  if (host.restoring && sessionStorage.lastListing) {
    const saved = JSON.parse(sessionStorage.lastListing);
    if (saved.hash === location.hash && Date.now() - saved.time < 300000) {
      history.replaceState({feed:saved.feed, scrollY:saved.scrollY},'');
    }
  }
  const updateTitle = () => parent.postMessage({type:'light-title', title:document.title},parentOrigin);
  new MutationObserver(updateTitle).observe(document.querySelector('title'),{childList:true,subtree:true});
  updateTitle();
}

function address(r, audio) {
  const url = publicUrl(r,audio);
  return manualHome && url === 'https://www.bilibili.com/' ? url + '#home' : url;
}
export function syncAddress(hash, replace = true, audio = false) {
  if (!embedded) return;
  const r = route(hash);
  const url = address(r,audio);
  parent.postMessage({type:'light-route',url,route:hash,replace,list:r.list},parentOrigin);
  return new URL(url).origin === parentOrigin;
}

// The host owns browser history. Replacing the frame state avoids creating a
// second Back step for each navigation. Cross-origin searches load normally.
export function navigate(hash, replace = false) {
  // The audio document shares the site navigation but has no feed renderer.
  if (location.pathname === '/player.html') {
    if (!embedded) location.assign('app.html' + hash);
    else if (syncAddress(hash, replace)) location.replace('app.html' + hash);
    return;
  }
  if (!embedded) {
    if (replace) location.replace(hash);
    else location.hash = hash;
    return;
  }
  if (history.state?.feed) {
    const saved = {hash:location.hash, time:Date.now(), feed:history.state.feed, scrollY:window.scrollY};
    try { sessionStorage.lastListing = JSON.stringify(saved); } catch { /* cache is optional */ }
  }
  if (!syncAddress(hash,replace)) return;
  history.replaceState(null,'',hash);
  window.dispatchEvent(new Event('hashchange'));
}
export function setLink(a, hash) {
  if (!embedded || !hash.startsWith('#')) {
    a.href = !embedded && location.pathname === '/player.html' && hash.startsWith('#') ? 'app.html' + hash : hash;
    if (embedded) a.target = '_top';
    return;
  }
  a.href = address(route(hash));
  a.target = '_top';
  a.onclick = e => {
    if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(hash);
  };
}
