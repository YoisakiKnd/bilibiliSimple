import {el, button, icon, toast} from './ui.js';
import {embedded} from './navigation.js';

function options() {
  const box = el('div','dm-options');
  box.hidden = true;
  function field(name,input) {
    const label = el('label');
    label.append(name,input);
    box.append(label);
    return input;
  }
  const density = field('密度',el('select'));
  for (const [v,name] of [[3,'精简'],[6,'标准'],[10,'密集']]) density.add(new Option(name,v));
  density.value = localStorage.dmDensity || '6';
  const opacity = field('不透明度',el('input'));
  opacity.type = 'range';
  opacity.min = 20;
  opacity.max = 100;
  opacity.value = localStorage.dmOpacity || '90';
  const words = field('屏蔽词',el('input','field'));
  words.placeholder = '用逗号分隔';
  words.maxLength = 300;
  words.value = localStorage.dmWords || '';
  box.onchange = () => {
    localStorage.dmDensity = density.value;
    localStorage.dmOpacity = opacity.value;
    localStorage.dmWords = words.value;
  };
  return {box,density,opacity,words};
}

export function stage(video, cid, enabled, signal, move) {
  const root = el('div','stage');
  const viewport = el('div','viewport');
  const bar = el('div','stage-bar');
  viewport.append(video);
  root.append(viewport,bar);
  let toggle;
  if (enabled) {
    const layer = el('div','dm-layer');
    layer.ariaHidden = 'true';
    viewport.append(layer);
    const settings = options();
    settings.opacity.oninput = () => { layer.style.opacity = settings.opacity.value / 100; };
    const status = el('span','dm-status');
    const config = button('',async () => {
      settings.box.hidden = !settings.box.hidden;
      config.ariaExpanded = String(!settings.box.hidden);
      if (!settings.box.hidden && !settings.area) {
        try {
          const {configureDanmaku} = await import('./danmaku.js');
          if (!signal.aborted) configureDanmaku?.(settings);
        } catch { if (!signal.aborted) toast('无法加载更多弹幕设置'); }
      }
    },'dm-config');
    config.title = config.ariaLabel = '弹幕设置';
    config.ariaExpanded = 'false';
    config.append(icon('settings'));
    toggle = button('弹幕',() => {
      const on = toggle.ariaPressed !== 'true';
      localStorage.danmaku = on ? 'on' : 'off';
      update(on);
    },'dm-toggle');
    toggle.prepend(icon('danmaku'));
    toggle.title = '开关弹幕（D）';
    bar.append(toggle,config,status);
    root.append(settings.box);
    let controller;
    async function update(on) {
      controller?.abort();
      toggle.ariaPressed = String(on);
      status.title = '';
      status.textContent = on ? '正在加载…' : '';
      if (!on) return;
      controller = new AbortController();
      const task = controller.signal;
      try {
        const {mountDanmaku} = await import('./danmaku.js');
        if (!task.aborted) await mountDanmaku({video,cid,layer,status,settings,signal:task});
      } catch (e) {
        if (task.aborted) return;
        controller.abort();
        toggle.ariaPressed = 'false';
        status.textContent = '加载失败，点弹幕重试';
        status.title = e.message;
      }
    }
    signal.addEventListener('abort',() => controller?.abort(),{once:true});
    update(localStorage.danmaku === 'on');
  }
  const wide = button('宽屏',() => {
    const expanded = root.closest('.watch-layout').classList.toggle('wide');
    wide.ariaPressed = String(expanded);
    wide.lastChild.textContent = expanded ? '恢复侧栏' : '宽屏';
  },'stage-wide');
  wide.prepend(icon('wide'));
  wide.ariaPressed = 'false';
  bar.append(wide);
  if (document.pictureInPictureEnabled && video.requestPictureInPicture) {
    const pip = button('画中画', async () => {
      try {
        if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
        else await video.requestPictureInPicture();
      } catch { toast('当前视频无法进入画中画'); }
    },'stage-pip');
    video.addEventListener('enterpictureinpicture',()=>{pip.textContent='退出画中画';},{signal});
    video.addEventListener('leavepictureinpicture',()=>{pip.textContent='画中画';},{signal});
    signal.addEventListener('abort',()=>{
      if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(()=>{});
    },{once:true});
    bar.append(pip);
  }
  const web = button('网页全屏',()=>{
    const on = root.classList.toggle('web-full');
    web.ariaPressed = String(on);
    web.textContent = on ? '退出网页全屏' : '网页全屏';
    if (on) video.focus({preventScroll:true});
  },'stage-web');
  web.ariaPressed = 'false';
  web.title = '网页全屏（W），按 Esc 退出';
  bar.append(web);
  const host = location.ancestorOrigins[0];
  const fullscreen = active => parent.postMessage({type:'light-full',active},host);
  const full = button('', async () => {
    if (embedded) return fullscreen(!root.classList.contains('expanded'));
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch { toast('当前页面无法全屏'); }
  },'stage-full');
  const sync = expanded => {
    if (expanded && root.classList.contains('web-full')) web.click();
    root.classList.toggle('expanded',expanded);
    full.ariaPressed = String(expanded);
    full.replaceChildren(icon(expanded ? 'shrink' : 'expand'), expanded ? '退出全屏' : '全屏');
    full.title = '播放器全屏（F）';
  };
  sync(false);
  bar.append(full);
  if (embedded) {
    window.addEventListener('message',e => {
      if (e.source === parent && e.origin === host && e.data?.type === 'light-full-state') sync(e.data.active);
    },{signal});
    signal.addEventListener('abort',() => { if (root.classList.contains('expanded')) fullscreen(false); },{once:true});
  } else document.addEventListener('fullscreenchange',() => sync(document.fullscreenElement === root),{signal});
  // Capture before the native controls apply their own seek/volume step.
  document.addEventListener('keydown',e => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || document.querySelector('dialog[open]') ||
        e.target.closest?.('input,textarea,select,[contenteditable],[role=textbox]')) return;
    const horizontal = e.code === 'ArrowLeft' || e.code === 'ArrowRight';
    const direction = e.code === 'ArrowRight' ? 1 : -1;
    if (e.shiftKey) {
      if (horizontal && move && !e.repeat) { e.preventDefault(); move(direction); }
      return;
    }
    if (e.target === document.body || e.target === video) {
      if (horizontal && Number.isFinite(video.duration)) {
        e.preventDefault();
        video.currentTime = Math.max(0,Math.min(video.duration,video.currentTime + direction*5));
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (e.repeat) return;
        if (video.paused) video.play().catch(()=>{});
        else video.pause();
      } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
        e.preventDefault();
        video.volume = Math.max(0,Math.min(1,video.volume+(e.code === 'ArrowUp' ? 0.05 : -0.05)));
        video.muted = false;
      }
    }
    if (e.repeat) return;
    const action = {KeyD:toggle,KeyF:full,KeyW:root.classList.contains('expanded') ? null : web,
      Escape:root.classList.contains('web-full') ? web : null}[e.code];
    if (action) { e.preventDefault(); action.click(); }
    if (e.code === 'KeyM') { e.preventDefault(); video.muted = !video.muted; }
  },{signal,capture:true});
  return root;
}
