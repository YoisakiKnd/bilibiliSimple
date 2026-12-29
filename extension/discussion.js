import {request} from './bili.js';
import {anchor,button,count,el} from './ui.js';
import {timedText} from './timestamps.js';
import {link} from './catalog.js';
import {commentButton, voteButton} from './interact.js';

function picture(src, avatar = false) {
  if (!src) return null;
  try {
    const u = new URL(src,'https://www.bilibili.com');
    if (!/^https?:$/.test(u.protocol) || !u.hostname.endsWith('.hdslb.com')) return null;
    const url = 'https://' + u.hostname + u.pathname.split('@')[0];
    const img = el('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = '';
    img.src = url + (avatar ? '@64w.webp' : '@160w.webp');
    if (avatar) return img;
    const a = anchor('',url,'reply-image');
    a.target = '_blank';
    a.rel = 'noopener';
    img.alt = '评论图片';
    a.append(img);
    return a;
  } catch { return null; }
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
  box.replaceChildren(el('p','reply-note',error.message),button('重试',retry,'pill'));
}

export function discussion(box, info, video, signal, interactive) {
  const params = {oid:info.aid,type:1};
  const tabs = el('div','reply-sort');
  const content = el('div','replies');
  const hot = button('热门',() => sort(3));
  const recent = button('最新',() => sort(2));
  tabs.append(hot,recent);
  if (interactive) box.append(commentButton(info.aid,signal));
  box.append(tabs,content);
  let mode, cursors, controller;

  function reply(item, parentSignal, root = null, pinned = false) {
    const row = el('div','reply');
    const user = item.member || {};
    const avatar = picture(user.avatar,true);
    if (avatar) row.append(avatar);
    const text = el('div','reply-body');
    const head = el('div','reply-head');
    const name = item.mid ? anchor(user.uname || '用户',link('space',{mid:item.mid})) : el('span','','用户');
    head.append(name);
    if (String(info.owner.mid) === String(item.mid)) head.append(el('span','tag','UP'));
    if (pinned) head.append(el('span','tag','置顶'));
    text.append(head,timedText(item.content?.message || '',video));
    for (const pic of (item.content?.pictures || []).slice(0,9)) {
      const link = picture(pic.img_src);
      if (link) text.append(link);
    }
    const foot = el('div','reply-meta');
    if (item.ctime) foot.append(el('span','',new Date(item.ctime*1000).toLocaleDateString()));
    if (interactive) foot.append(voteButton(info.aid,item,parentSignal),commentButton(info.aid,parentSignal,item,root));
    else foot.append(el('span','',count(item.like || 0) + ' 赞'));
    if (item.up_action?.like) foot.append(el('span','tag','UP 主赞过'));
    text.append(foot);
    if (!root && item.rcount > 0) {
      const thread = el('div','thread');
      thread.hidden = true;
      const label = count(item.rcount) + ' 条回复';
      let task;
      const expand = button(label,() => {
        thread.hidden = !thread.hidden;
        expand.ariaExpanded = String(!thread.hidden);
        expand.textContent = thread.hidden ? label : '收起回复';
        if (thread.hidden) {
          task?.abort();
          thread.replaceChildren();
        } else loadThread(0);
      },'thread-toggle');
      expand.ariaExpanded = 'false';
      foot.append(expand);
      text.append(thread);
      async function loadThread(index) {
        task?.abort();
        task = new AbortController();
        const scope = AbortSignal.any([task.signal,parentSignal]);
        thread.textContent = '正在读取回复…';
        try {
          const data = await request('/x/v2/reply/reply',{...params,root:item.rpid_str || item.rpid,pn:index+1,ps:10},scope);
          if (scope.aborted) return;
          const rows = data.replies || [];
          thread.replaceChildren(...rows.map(r => reply(r,scope,item.rpid_str || item.rpid)));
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
    box.scrollTop = 0;
    try {
      const data = await request('/x/v2/reply/main',{...params,mode,next:cursors[index],ps:20},scope);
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
    } catch (e) { if (!scope.aborted) failed(content,e,() => loadPage(index)); }
  }
  sort(3);
}
