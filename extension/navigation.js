import {publicUrl, route} from './catalog.js';

const parentOrigin = location.ancestorOrigins[0];
export const embedded = window !== top;
let manualHome = false;

// Short-lived, tab-local snapshots. The host's history is visible to the site,
// so keep the cards here and only remember the offset for personal listings.
let listing;
export function trackListing(r, opts) {
  listing = null;
  if (localStorage.privateMode === 'on' || r.room || !['home','hot','following','search','space','recent','queue','later','fav','live'].includes(r.name)) return;
  if (r.keyword && !opts.saveSearchHistory) return;
  listing = {hash:location.hash || '#home', scrollY:history.state?.scrollY ?? 0,
    publicFeed:['home','hot','search'].includes(r.name) && !r.users};
}
function listings() {
  try {
    return JSON.parse(sessionStorage.listingCache || '[]').filter(item => Date.now() - item.time < 300000);
  } catch { return []; }
}
function saveListing(scrollY = window.scrollY) {
  if (!listing || localStorage.privateMode === 'on') return;
  const {hash,publicFeed} = listing;
  // A second navigation can happen before the first hashchange renders.
  if (hash !== (location.hash || '#home')) return;
  const saved = {hash, time:Date.now(), scrollY};
  try {
    if (publicFeed) saved.feed = history.state?.feed;
    const rest = listings().filter(item => item.hash !== hash).slice(0,4);
    sessionStorage.listingCache = JSON.stringify([saved, ...rest]);
  } catch { /* cache is optional */ }
}
function restoreListing() {
  if (location.pathname !== '/app.html' || localStorage.privateMode === 'on') return;
  const saved = listings().find(item => item.hash === (location.hash || '#home'));
  if (saved) history.replaceState({feed:saved.feed,scrollY:saved.scrollY},'');
}

// Only communicate with our own top-level content script. Do not run the
// extension UI in an arbitrary iframe on a native site page.
if (embedded) {
  const tab = await chrome.tabs.getCurrent();
  const host = await chrome.tabs.sendMessage(tab.id, 'light-host', {frameId:0}).catch(() => null);
  if (!host || location.ancestorOrigins.length !== 1) throw new Error('无效的轻站入口');
  manualHome = host.manualHome;
  if (host.restoring) restoreListing();
  const updateTitle = () => parent.postMessage({type:'light-title', title:document.title},parentOrigin);
  new MutationObserver(updateTitle).observe(document.querySelector('title'),{childList:true,subtree:true});
  updateTitle();
} else if (location.pathname === '/app.html') {
  // Standalone extension tabs also support ordinary fragment links.
  window.navigation?.addEventListener('navigate', event => {
    if (event.hashChange || event.navigationType === 'traverse') saveListing();
  });
  window.navigation?.addEventListener('currententrychange', event => {
    if (event.navigationType === 'traverse') restoreListing();
  });
}
// A removed host iframe can already report scrollY=0 at pagehide. Keep only
// the last visible offset in memory; never serialize cards on a scroll event.
window.addEventListener('scroll', () => {
  if (listing) listing.scrollY = window.scrollY;
}, {passive:true});
window.addEventListener('pagehide', () => {
  if (listing) saveListing(listing.scrollY);
});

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
  saveListing();
  if (!syncAddress(hash,replace)) {
    listing = null; // Already saved before the cross-origin host navigation.
    return;
  }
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
