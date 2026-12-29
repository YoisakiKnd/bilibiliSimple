// Runs only in the top document, in the extension's isolated world.
(() => {
  const watch = /^\/video\/(BV[\da-z]{10}|av\d+)\/?$/i;
  const local = /^#(home|hot|following|recent|queue|later|fav|settings)(\?|$)/;
  function supported(url) {
    if (url.searchParams.get('bs_original') === '1') return false;
    if (url.origin === 'https://search.bilibili.com') return /^\/(all|video)\/?$/.test(url.pathname);
    return url.origin === 'https://www.bilibili.com' && (isHome(url) || watch.test(url.pathname));
  }
  function isHome(url) { return url.pathname === '/' || url.pathname === '/index.html'; }
  const url = new URL(location.href);
  if (window !== top || !supported(url)) return;
  function manual(target) {
    return isHome(target) ? local.test(target.hash) : watch.test(target.pathname) && target.hash === '#listen';
  }
  if (globalThis.lightManualOnly && !manual(url)) {
    // A fragment-only navigation doesn't create a new document. Reload only
    // on explicit manual entry, never on ordinary native-page hash changes.
    window.addEventListener('hashchange', () => {
      const current = new URL(location.href);
      if (supported(current) && manual(current)) location.reload();
    });
    return;
  }

  // Stop parsing before the site's application and media player start. Keep the
  // real document URL; app code and storage live in the extension origin.
  document.open();
  document.write('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>轻站</title></head><body></body></html>');
  document.close();
  const body = document.body;
  const extension = new URL(chrome.runtime.getURL('/')).origin;
  let frame, restoring;
  function mount(event) {
    restoring = event?.type === 'popstate' || (!frame && performance.getEntriesByType('navigation')[0]?.type === 'back_forward');
    const current = new URL(location.href);
    const id = current.pathname.match(watch)?.[1];
    const audio = id && current.hash === '#listen';
    let hash = '#' + current.href.split('#')[0];
    if (isHome(current) && local.test(current.hash)) hash = current.hash;
    const saved = history.state;
    if (saved?.lightUrl === current.href && typeof saved.lightRoute === 'string' && saved.lightRoute.startsWith('#')) {
      hash = saved.lightRoute;
    }
    if (audio) {
      const params = new URLSearchParams({id, p:current.searchParams.get('p') || '1'});
      if (current.searchParams.has('t')) params.set('t', current.searchParams.get('t'));
      if (saved?.lightUrl === current.href && saved.list) params.set('list',saved.list);
      hash = '#' + params;
    }
    frame = document.createElement('iframe');
    frame.title = '轻站';
    frame.allow = 'autoplay; fullscreen; picture-in-picture; clipboard-write';
    frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;background:Canvas';
    frame.src = chrome.runtime.getURL(audio ? 'player.html' : 'app.html') + hash;
    body.replaceChildren(frame);
    frame.focus();
  }
  // Chrome may deny fullscreen to an extension-origin subframe. Enter it
  // on the host iframe, then let the player fill the frame, including cues.
  function syncFullscreen() {
    frame.contentWindow.postMessage({type:'light-full-state',active:document.fullscreenElement === frame},extension);
  }
  document.addEventListener('fullscreenchange',syncFullscreen);
  window.addEventListener('message', event => {
    if (event.origin !== extension || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (data?.type === 'light-full') {
      if (data.active && navigator.userActivation.isActive && !document.fullscreenElement) {
        frame.requestFullscreen().catch(syncFullscreen);
      } else if (!data.active && document.fullscreenElement === frame) {
        document.exitFullscreen().catch(syncFullscreen);
      }
      return;
    }
    if (data?.type === 'light-title') {
      document.title = data.title;
      return;
    }
    if (data?.type !== 'light-route') return;
    const target = new URL(data.url);
    if (!supported(target)) return;
    if (target.origin !== location.origin) {
      location[data.replace ? 'replace' : 'assign'](target.href);
      return;
    }
    const state = {lightRoute:data.route, lightUrl:target.href, list:data.list};
    // Starting an audio queue opens a player; switching modes within a
    // video or advancing an audio track just updates that player's entry.
    const openingAudio = /^(#queue|#recent)/.test(location.hash) && target.hash === '#listen';
    const replace = (data.replace && !openingAudio) || target.href === location.href;
    history[replace ? 'replaceState' : 'pushState'](state,'',target.href);
  });
  window.addEventListener('popstate',mount);
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message === 'light-host') {
      respond({manualHome:!!globalThis.lightManualOnly && isHome(url), restoring});
      return;
    }
    if (message !== 'light-settings') return;
    if (location.origin === 'https://www.bilibili.com') {
      history.pushState(null,'','/#settings');
      mount();
    } else location.assign('https://www.bilibili.com/#settings');
    respond(true);
  });
  mount();
})();
