import {original, publicUrl} from './catalog.js';
import {anchor, button, el, icon, listen, toast} from './ui.js';

// Reopening a card's menu must not reset its saved/pending account action.
const laterControls = new WeakMap();
let page = new AbortController();
window.addEventListener('hashchange',()=>{
  page.abort();
  page = new AbortController();
});

function blockForm(panel,opts,video) {
  const form = el('form','block-form');
  const input = el('input','field');
  input.ariaLabel = '过滤词';
  input.placeholder = '标题关键词或 UP 主';
  input.value = (video.author || video.title || '').slice(0,200);
  input.maxLength = 200;
  input.required = true;
  const confirm = el('button','pill accent','确认屏蔽');
  form.onsubmit = async event => {
    event.preventDefault();
    const word = input.value.trim();
    if (!word || confirm.disabled) return input.focus();
    confirm.disabled = true;
    try {
      const {blocked} = await chrome.storage.local.get({blocked:[]});
      const words = [...new Set([...blocked,word])];
      if (words.length > 500) return toast('最多可添加 500 个过滤词');
      await chrome.storage.local.set({blocked:words});
      opts.blocked = words;
      if (panel.isConnected) panel.hidePopover();
      window.dispatchEvent(new Event('browse-filter'));
      toast('已屏蔽，可在偏好设置中修改');
    } catch { toast('未能保存过滤词'); }
    finally { confirm.disabled = false; }
  };
  form.append(el('small','','在推荐、热门、动态和搜索中过滤匹配的标题或 UP 主'),input,confirm);
  panel.replaceChildren(form);
  input.select();
}

// Build controls only after a user requests them. Native popovers handle
// Escape, outside clicks and stacking without a document-wide click handler.
export async function cardMenu(trigger,video,watch,opts) {
  const panel = el('div','card-menu');
  panel.setAttribute('role','dialog');
  panel.ariaLabel = '视频操作';
  panel.popover = 'auto';
  function add(node,name) {
    node.prepend(icon(name));
    panel.append(node);
  }
  const queue = opts.modules.queue !== false;
  const later = video.aid && opts.modules.interact !== false && opts.modules.later !== false && !location.hash.startsWith('#later');
  const [library,interact] = await Promise.all([queue && import('./library.js'),later && import('./interact.js')]);
  if (!trigger.isConnected) return;
  if (opts.modules.listen !== false) add(button('只听',async ()=>{
    panel.hidePopover();
    try { await listen(watch); } catch { toast('无法切换到只听模式'); }
  },'card-listen'),'listen');
  if (library.saveToList) add(button('存入其他清单',async ()=>{
    panel.hidePopover();
    try { await library.saveToList([video]); }
    catch { toast('无法打开清单，请稍后重试'); }
  },'card-playlist'),'queue');
  if (later) {
    if (!laterControls.has(trigger)) laterControls.set(trigger,interact.laterButton(video.aid,page.signal));
    const control = laterControls.get(trigger);
    if (!control.querySelector('svg')) control.prepend(icon('later'));
    panel.append(control);
  }
  add(button('复制链接',async ()=>{
    try {
      await navigator.clipboard.writeText(publicUrl({name:'watch',id:video.id,p:video.p}));
      toast('已复制视频链接');
    } catch { toast('复制失败，可右键复制视频链接'); }
    if (panel.isConnected) panel.hidePopover();
  },'card-copy'),'copy');
  const native = anchor('在原版打开',original({...watch,name:'watch'}),'card-native');
  native.target = '_blank';
  native.rel = 'noopener noreferrer';
  add(native,'external');
  add(button('屏蔽关键词 / UP 主',()=>blockForm(panel,opts,video),'card-block'),'block');
  trigger.ariaExpanded = 'true';
  panel.addEventListener('beforetoggle',event=>{
    if (event.newState !== 'closed') return;
    trigger.ariaExpanded = 'false';
    queueMicrotask(()=>{
      panel.replaceChildren();
      panel.remove();
    });
  });
  trigger.after(panel);
  panel.showPopover();
  const rect = trigger.getBoundingClientRect();
  panel.style.left = Math.max(8,rect.right-panel.offsetWidth)+'px';
  panel.style.top = Math.max(8,Math.min(rect.bottom+4,innerHeight-panel.offsetHeight-8))+'px';
  panel.firstElementChild.focus({preventScroll:true});
}
