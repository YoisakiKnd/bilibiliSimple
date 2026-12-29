import {request} from './bili.js';
import {anchor,button,count,el} from './ui.js';
import {siteLink,timedText} from './timestamps.js';
import {link} from './catalog.js';
import {commentButton, voteButton} from './interact.js';

function imageURL(src) {
  if (!src) return null;
  try {
    const u = new URL(src,'https://www.bilibili.com');
    if (!/^https?:$/.test(u.protocol) || !u.hostname.endsWith('.hdslb.com')) return null;
    return 'https://' + u.hostname + u.pathname.split('@')[0];
  } catch { return null; }
}

function picture(src, alt = '') {
  const url = imageURL(src);
  if (!url) return null;
  const img = el('img');
  img.loading = 'lazy';
  img.decoding = 'async';
  img.alt = alt;
  img.onerror = () => img.replaceWith(alt);
  img.src = url + '@64w.webp';
  return img;
}

function gallery(urls,signal) {
  function open(index) {
    const dialog = el('dialog','surface reply-preview');
    dialog.ariaLabel = '查看评论图片';
    const close = () => dialog.close();
    const controls = el('div','actions');
    const image = el('img');
    const note = el('span');
    const show = i => {
      index = (i + urls.length) % urls.length;
      note.textContent = (index+1) + ' / ' + urls.length;
      image.alt = '评论图片 ' + (index+1);
      image.src = urls[index];
    };
    if (urls.length > 1) {
      controls.append(button('上一张',()=>show(index-1)),note,button('下一张',()=>show(index+1)));
      dialog.onkeydown = e => {
        if (e.key === 'ArrowLeft') show(index-1);
        if (e.key === 'ArrowRight') show(index+1);
      };
    }
    controls.append(button('关闭',close,'pill'));
    dialog.append(image,controls);
    document.body.append(dialog);
    dialog.onclick = e => { if (e.target === image || e.target === dialog) close(); };
    signal.addEventListener('abort',close,{once:true});
    dialog.onclose = () => { signal.removeEventListener('abort',close); dialog.remove(); };
    show(index);
    dialog.showModal();
  }
  return urls.map((url,index) => {
    const a = anchor('',url,'reply-image');
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.onclick = e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      open(index);
    };
    const img = el('img');
    img.alt = '放大评论图片 ' + (index+1);
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = url + '@160w.webp';
    a.append(img);
    return a;
  });
}

function messageNodes(content,video) {
  const message = String(content?.message || '');
  let richNodes = 0;
  const paragraph = timedText(message,video,value => {
    const fragment = document.createDocumentFragment();
    const tokens = /https?:\/\/[^\s<>'"，。！？、（）]+|(?<![\w/])(?:BV[\da-z]{10}|av\d+)(?!\w)|\[[^\[\]\n]{1,60}\]|@[^\s:：，。！？、]{1,40}/gi;
    let offset = 0;
    for (const match of value.matchAll(tokens)) {
      if (richNodes >= 100) break;
      const token = match[0];
      let node;
      if (token.startsWith('[')) {
        node = picture(content.emote?.[token]?.url,token);
        if (node) node.className = 'reply-emote';
      } else if (token.startsWith('@')) {
        const mid = content.at_name_to_mid?.[token.slice(1)];
        if (/^[1-9]\d{0,19}$/.test(mid)) node = anchor(token,link('space',{mid}),'reply-link');
      } else {
        const route = siteLink(token);
        if (route) node = anchor(content.jump_url?.[token]?.title || token,route,'reply-link');
      }
      if (!node) continue;
      richNodes++;
      fragment.append(value.slice(offset,match.index),node);
      offset = match.index + token.length;
    }
    fragment.append(value.slice(offset));
    return fragment;
  });
  if (message.length <= 160 && message.split('\n').length <= 5) return [paragraph];
  paragraph.className = 'reply-clamped';
  const fold = button('展开全文',() => {
    const folded = paragraph.classList.toggle('reply-clamped');
    fold.textContent = folded ? '展开全文' : '收起全文';
    fold.ariaExpanded = String(!folded);
    if (folded) paragraph.scrollIntoView({block:'nearest'});
  },'reply-fold');
  fold.ariaExpanded = 'false';
  return [paragraph,fold];
}

function pageButtons(index, next, change) {
  const nav = el('div','discussion-pages');
  const prev = button('上一页',() => change(index-1),'pill');
  const more = button('下一页',() => change(index+1),'pill');
  prev.disabled = !index;
  more.disabled = !next;
  nav.append(prev,el('span','', '第 ' + (index+1) + ' 页'),more);
  return nav;
}

function failed(box, error, retry) {
  const message = error.name === 'TimeoutError' ? '加载超时，请检查网络' : error.message;
  box.replaceChildren(el('p','reply-note',message),button('重试',retry,'pill'));
}

export function discussion(box, info, video, signal, interactive) {
  if (!document.querySelector('link[href="discussion.css"]')) {
    const css = el('link');
    css.rel = 'stylesheet';
    css.href = 'discussion.css';
    document.head.append(css);
  }
  const params = {oid:info.aid,type:1};
  const tabs = el('div','reply-sort');
  const content = el('div','replies');
  const hot = button('热门',() => sort(3));
  const recent = button('最新',() => sort(2));
  tabs.append(hot,recent);
  const filter = el('input','field reply-filter');
  filter.type = 'search';
  filter.placeholder = '屏蔽评论词或昵称，用逗号分隔';
  filter.ariaLabel = filter.placeholder;
  filter.maxLength = 300;
  filter.value = localStorage.commentWords || '';
  const notice = el('span','reply-note');
  notice.setAttribute('role','status');
  const sources = new WeakMap();
  function applyFilter() {
    const words = filter.value.toLowerCase().split(/[,，]/).map(s=>s.trim()).filter(Boolean);
    let hidden = 0;
    for (const row of content.querySelectorAll('.reply')) {
      row.hidden = words.some(word=>sources.get(row).includes(word));
      if (row.hidden) hidden++;
    }
    notice.textContent = hidden ? '已屏蔽 ' + hidden + ' 条评论或回复' : '';
  }
  filter.oninput = applyFilter;
  filter.onchange = () => { localStorage.commentWords = filter.value; };
  if (interactive) box.append(commentButton(info.aid,signal,null,null,video,() => sort(2)));
  box.append(tabs,filter,notice,content);
  let mode, cursors, controller;

  function reply(item, parentSignal, root = null, pinned = false, refresh) {
    const row = el('div','reply');
    const user = item.member || {};
    sources.set(row,((user.uname || '')+'\n'+(item.content?.message || '')).toLowerCase());
    const avatar = picture(user.avatar);
    if (avatar) row.append(avatar);
    const text = el('div','reply-body');
    const head = el('div','reply-head');
    const name = item.mid ? anchor(user.uname || '用户',link('space',{mid:item.mid})) : el('span','','用户');
    head.append(name);
    if (String(info.owner.mid) === String(item.mid)) head.append(el('span','tag','UP'));
    if (pinned) head.append(el('span','tag','置顶'));
    text.append(head,...messageNodes(item.content,video));
    const urls = (item.content?.pictures || []).slice(0,9).map(pic=>imageURL(pic.img_src)).filter(Boolean);
    if (urls.length) text.append(...gallery(urls,parentSignal));
    const foot = el('div','reply-meta');
    if (item.ctime) foot.append(el('span','',new Date(item.ctime*1000).toLocaleDateString()));
    if (interactive) foot.append(voteButton(info.aid,item,parentSignal),commentButton(info.aid,parentSignal,item,root,video,()=>refresh()));
    else foot.append(el('span','',count(item.like || 0) + ' 赞'));
    if (item.up_action?.like) foot.append(el('span','tag','UP 主赞过'));
    text.append(foot);
    if (!root && (interactive || item.rcount > 0)) {
      const thread = el('div','thread');
      thread.hidden = true;
      let label = count(item.rcount || 0) + ' 条回复';
      let task;
      const expand = button(label,() => {
        thread.hidden = !thread.hidden;
        expand.ariaExpanded = String(!thread.hidden);
        expand.textContent = thread.hidden ? label : '收起回复';
        if (thread.hidden) {
          task?.abort();
          thread.replaceChildren();
          applyFilter();
        } else loadThread(0);
      },'thread-toggle');
      expand.ariaExpanded = 'false';
      function attachThread() {
        foot.append(expand);
        text.append(thread);
      }
      refresh = () => {
        if (!expand.parentElement) attachThread();
        label = '查看回复';
        if (thread.hidden) expand.click();
        else loadThread(0);
      };
      if (item.rcount > 0) attachThread();
      async function loadThread(index) {
        task?.abort();
        task = new AbortController();
        const scope = AbortSignal.any([task.signal,parentSignal]);
        thread.textContent = '正在读取回复…';
        try {
          const data = await request('/x/v2/reply/reply',{...params,root:item.rpid_str || item.rpid,pn:index+1,ps:10},
            AbortSignal.any([scope,AbortSignal.timeout(12000)]));
          if (scope.aborted) return;
          const rows = data.replies || [];
          if (data.page?.count) label = count(data.page.count)+' 条回复';
          thread.replaceChildren(...rows.map(r => reply(r,scope,item.rpid_str || item.rpid,false,refresh)));
          applyFilter();
          if (!rows.length) thread.textContent = '暂无可见回复';
          const more = (index+1)*10 < (data.page?.count ?? item.rcount);
          if (index || more) thread.append(pageButtons(index,more,i => {
            expand.scrollIntoView({block:'nearest'});
            loadThread(i);
          }));
        } catch (e) { if (!scope.aborted) failed(thread,e,() => loadThread(index)); }
      }
    }
    row.append(text);
    return row;
  }

  function sort(value) {
    mode = value;
    hot.ariaPressed = String(mode === 3);
    recent.ariaPressed = String(mode === 2);
    cursors = [0];
    loadPage(0);
  }
  async function loadPage(index) {
    controller?.abort();
    controller = new AbortController();
    const scope = AbortSignal.any([signal,controller.signal]);
    content.textContent = '正在读取评论…';
    notice.textContent = '';
    box.scrollTop = 0;
    try {
      const data = await request('/x/v2/reply/main',{...params,mode,next:cursors[index],ps:20},
        AbortSignal.any([scope,AbortSignal.timeout(12000)]));
      if (scope.aborted) return;
      const pin = !index && data.top?.upper;
      const items = data.replies || [];
      const seen = new Set();
      const nodes = [];
      for (const item of pin ? [pin,...items] : items) {
        const id = String(item.rpid_str || item.rpid);
        if (seen.has(id)) continue;
        seen.add(id);
        nodes.push(reply(item,scope,false,item === pin));
      }
      if (!nodes.length) nodes.push(el('p','reply-note','暂无可见评论'));
      const next = data.cursor?.next;
      const more = !data.cursor?.is_end && next != null && next !== cursors[index] && items.length > 0;
      if (more) cursors[index+1] = next;
      if (index || more) nodes.push(pageButtons(index,more,loadPage));
      if (!index && !more && items.length <= 3 && data.cursor?.all_count > 20) {
        nodes.push(el('p','reply-note','B 站当前只返回部分评论，可登录后重试或前往原版查看。'));
      }
      content.replaceChildren(...nodes);
      applyFilter();
    } catch (e) { if (!scope.aborted) failed(content,e,() => loadPage(index)); }
  }
  sort(3);
}
