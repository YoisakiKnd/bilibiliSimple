// Runs only in the top document, in the extension's isolated world.
(() => {
  const watch = /^\/video\/(BV[\da-z]{10}|av\d+)\/?$/i;
  const local = /^#(home|live|hot|following|recent|queue|later|fav|settings|space|account)(\?|$)/;
  function supported(url) {
    if (url.searchParams.get('bs_original') === '1') return false;
    if (url.origin === 'https://search.bilibili.com') return /^\/(all|video|upuser)\/?$/.test(url.pathname);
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
    const openingAudio = !watch.test(location.pathname) && target.hash === '#listen';
    const replace = (data.replace && !openingAudio) || target.href === location.href;
    history[replace ? 'replaceState' : 'pushState'](state,'',target.href);
  });
  window.addEventListener('popstate',mount);
  // Only our extension UI can submit these specific Bilibili forms. Keep
  // the site's CSRF field here, never in postMessage, storage or a URL.
  const forms = new Map([
    ['like','web-interface/archive/like'],['coin','web-interface/coin/add'],
    ['save','v3/fav/resource/deal'],['follow','relation/modify'],
    ['later','v2/history/toview/add'],['remove','v2/history/toview/del'],
    ['comment','v2/reply/add'],['vote','v2/reply/action'],['danmaku','v2/dm/post']
  ]);
  const csrfToken = () => document.cookie.match(/(?:^|;\s*)bili_jct=([a-f\d]{32})(?:;|$)/i)?.[1];
  async function submit({action,fields}) {
    const csrf = csrfToken();
    if (!csrf) return {error:'请在原版 B 站登录后再操作'};
    const response = await fetch('https://api.bilibili.com/x/' + forms.get(action),{
      method:'POST',credentials:'include',redirect:'error',signal:AbortSignal.timeout(15000),
      body:new URLSearchParams({...fields,csrf,csrf_token:csrf})
    });
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (result.code !== 0) return {error:result.message || '提交失败，请在原版确认账号状态'};
    return {ok:true};
  }
  // Live APIs allow www.bilibili.com through CORS. No extra host access or
  // general-purpose URL proxy: only the local live screen can ask for these.
  const liveOrigin = 'https://api.live.bilibili.com/';
  const pending = new Map();
  let currentRoom, sending = false;
  function cancelReads() {
    for (const controller of pending.values()) controller.abort();
    pending.clear();
    currentRoom = null;
  }
  window.addEventListener('pagehide',cancelReads);
  window.addEventListener('popstate',cancelReads);
  async function readLive({action,room,qn,page=1,area,uid},signal) {
    const endpoints = {
      index:['xlive/web-interface/v1/index/getList',{platform:'web'}],
      following:['xlive/web-ucenter/v1/xfetter/GetWebList',{page,page_size:20}],
      area:['xlive/web-interface/v1/second/getList',{platform:'web',parent_area_id:area,area_id:0,page,page_size:20}],
      master:['live_user/v1/Master/info',{uid}],
      info:['room/v1/Room/get_info',{room_id:room}],
      messages:['xlive/web-room/v1/dM/gethistory',{roomid:room}],
      chat:['xlive/web-room/v1/index/getDanmuInfo',{id:room,type:0}],
      play:['xlive/web-room/v2/index/getRoomPlayInfo',{room_id:room,protocol:'0,1',format:'0,1,2',codec:'0,1,2',qn,platform:'web',ptype:8}]
    };
    if (!Object.hasOwn(endpoints,action) || !Number.isInteger(page) || page < 1 || page > 1000 ||
        (action === 'area' && !/^[1-9]\d{0,4}$/.test(area)) ||
        (action === 'master' && !/^[1-9]\d{0,19}$/.test(uid)) ||
        (!['index','following','area','master'].includes(action) && !/^[1-9]\d{0,11}$/.test(room)) ||
        (action === 'play' && !/^\d{1,5}$/.test(qn))) return {error:'直播参数无效'};
    const [path,params] = endpoints[action];
    if (action === 'info') currentRoom = null;
    if (action === 'play' && currentRoom) currentRoom.allowed = false;
    const response = await fetch(liveOrigin+path+'?'+new URLSearchParams(params),{
      credentials:'include',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])
    });
    if (!response.ok) return {error:'直播接口暂不可用（'+response.status+'），请稍后重试或切换原版'};
    const {code,message,data} = await response.json();
    if (code === -101) return {error:'请先在原版 B 站登录'};
    if (code === -352 || code === -799) return {error:'B 站暂时限制了访问，请稍后重试'};
    if (!signal.aborted && action === 'info' && code === 0 && data?.live_status === 1) {
      currentRoom = {requested:room,id:String(data.room_id || room),allowed:false};
    }
    if (!signal.aborted && action === 'play' && currentRoom?.id === room && code === 0 && data?.live_status === 1) {
      currentRoom.allowed = !data.is_locked && !data.is_hidden && !data.is_area_block && !data.is_limited && (!data.encrypted || data.pwd_verified);
    }
    return code === 0 && data ? {data} : {error:message || '暂无直播信息'};
  }
  // The web room player's /msg/send form. A single deliberate click, no
  // optimistic echo or retries, and no alternate path around verification.
  async function speak({room,text}) {
    const requested = new URLSearchParams(location.hash.split('?')[1]).get('room');
    if (!navigator.userActivation.isActive || !currentRoom?.allowed || currentRoom.requested !== requested || currentRoom.id !== room ||
        typeof text !== 'string' || !text.trim() || text.length > 30 || /[\u0000-\u001f]/.test(text)) return {error:'请在当前直播间手动发送 1–30 字'};
    if (sending) return {error:'上一条正在提交，请稍候'};
    const csrf = csrfToken();
    if (!csrf) return {error:'请在原版 B 站登录后再发送'};
    const body = new FormData();
    const fields = {msg:text.trim(),roomid:room,color:16777215,fontsize:25,mode:1,rnd:Math.floor(Date.now()/1000),data_extend:'{}',csrf,csrf_token:csrf};
    for (const [key,value] of Object.entries(fields)) body.set(key,value);
    sending = true;
    try {
      const {modules={}} = await chrome.storage.local.get('modules');
      if (modules.live === false || modules.interact === false || !currentRoom?.allowed || currentRoom.id !== room ||
          new URLSearchParams(location.hash.split('?')[1]).get('room') !== requested) return {error:'直播间已切换或账号互动已关闭'};
      const response = await fetch(liveOrigin+'msg/send',{method:'POST',credentials:'include',redirect:'error',body,signal:AbortSignal.timeout(12000)});
      if (!response.ok) throw new Error();
      const {code,message,msg} = await response.json();
      const reason = message || msg;
      if (code === -101) return {error:'请在原版 B 站登录后再发送'};
      if (code === -352 || code === -799) return {error:'发言受限，请在原版确认'};
      if (code !== 0 || (reason && !/^(ok|0)$/i.test(reason))) return {error:reason || '发言受限，请到原版确认'};
      return {data:{ok:true}};
    } finally { sending = false; }
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type === 'light-live') {
      if (sender.id !== chrome.runtime.id || sender.url?.split('#')[0] !== chrome.runtime.getURL('app.html') ||
          location.hostname !== 'www.bilibili.com') return;
      const {action,requestId} = message;
      if (action === 'cancel') {
        pending.get(requestId)?.abort();
        return;
      }
      if (!/^#live(\?|$)/.test(location.hash)) return;
      if (action === 'speak') {
        speak(message).then(respond,()=>respond({error:'未收到发送结果，请先在原版核对，避免重复发送'}));
        return true;
      }
      const controller = new AbortController();
      pending.set(requestId,controller);
      readLive(message,controller.signal).then(respond,()=>respond({error:'直播接口暂不可用，请稍后重试'}))
        .finally(()=>pending.delete(requestId));
      return true;
    }
    if (message?.type === 'light-submit') {
      if (sender.id !== chrome.runtime.id || sender.url?.split('#')[0] !== chrome.runtime.getURL('app.html') ||
          location.hostname !== 'www.bilibili.com' || !forms.has(message.action)) return;
      submit(message).then(respond,()=>respond({error:'未收到提交结果，请先在原站核对，避免重复操作'}));
      return true;
    }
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
