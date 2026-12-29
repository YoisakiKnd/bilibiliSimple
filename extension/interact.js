import {button, el, toast, time, count} from './ui.js';
import {request} from './bili.js';

// Writes originate only from explicit controls. Never replay a failed request:
// a missing response doesn't tell us whether the server applied the change.
async function post(action,fields,signal) {
  const tab = await chrome.tabs.getCurrent();
  signal.throwIfAborted();
  const answer = await chrome.tabs.sendMessage(tab.id,{type:'light-submit',action,fields},{frameId:0})
    .catch(()=>null);
  signal.throwIfAborted();
  if (!answer?.ok) throw new Error(answer?.error || '无法确认结果，请在原版查看后刷新轻站');
}
function control(label,signal,run,cls='pill') {
  const b = button(label,async () => {
    if (b.disabled || signal.aborted) return;
    b.disabled = true;
    b.ariaBusy = 'true';
    try { await run(b); }
    catch (e) {
      if (!signal.aborted) {
        const status = b.closest('dialog')?.querySelector('[role=status]');
        if (status) status.textContent = e.message;
        else toast(e.message);
      }
    } finally { b.disabled = false; b.ariaBusy = 'false'; }
  },cls);
  return b;
}
function promptAction(title,label,signal,submit) {
  const modal = el('dialog','surface confirm-action');
  const fields = el('div','confirm-fields');
  const actions = el('div','actions');
  const feedback = el('p','notice');
  feedback.setAttribute('role','status');
  const stop = () => modal.close();
  const cancel = button('取消',stop,'pill');
  const confirm = control(label,signal,async () => {
    cancel.disabled = true;
    const inputs = fields.querySelectorAll('input,select,textarea,button');
    for (const input of inputs) input.disabled = true;
    feedback.textContent = '提交中…';
    try { await submit(); stop(); }
    finally {
      cancel.disabled = false;
      for (const input of inputs) input.disabled = false;
    }
  },'pill accent confirm');
  modal.oncancel = e => { if (confirm.disabled) e.preventDefault(); };
  actions.append(cancel,confirm);
  modal.append(el('h2','',title),fields,feedback,actions);
  document.body.append(modal);
  signal.addEventListener('abort',stop,{once:true});
  modal.onclose = () => { signal.removeEventListener('abort',stop); modal.remove(); };
  modal.showModal();
  return fields;
}
export function followButton(mid,following,signal) {
  const b = control('',signal,async () => {
    const update = async () => {
      await post('follow',{fid:mid,act:following ? 2 : 1,re_src:11},signal);
      following = !following;
      show();
    };
    if (following) promptAction('不再关注这个 UP 主？','确认取消关注',signal,update);
    else await update();
  },'pill follow');
  function show() {
    b.ariaPressed = String(!!following);
    b.textContent = following ? '已关注' : '关注';
    b.title = following ? '取消关注' : '关注 UP 主';
  }
  show();
  return b;
}
export function laterButton(aid,signal,removed) {
  let saved = !!removed;
  const b = control(saved ? '移除' : '稍后再看',signal,async () => {
    await post(saved ? 'remove' : 'later',{aid},signal);
    saved = !saved;
    b.ariaPressed = String(saved);
    b.textContent = saved ? '移出稍后再看' : '稍后再看';
    toast(saved ? '已加入稍后再看' : '已移出稍后再看');
    if (!saved) removed?.();
  },'pill watch-later');
  b.ariaPressed = String(saved);
  return b;
}
export function videoActions(panel,info,cid,video,opts,signal) {
  const {aid,owner} = info;
  const row = el('div','actions interactions');
  const like = control('点赞',signal,async () => {
    const undo = like.ariaPressed === 'true';
    await post('like',{aid,like:undo ? 2 : 1},signal);
    like.ariaPressed = String(!undo);
    like.textContent = undo ? '点赞' : '已点赞';
  },'pill like');
  let coins = 0;
  const maximum = info.copyright === 1 ? 2 : 1;
  const coin = control('投币',signal,async () => {
    if (coins >= maximum) return toast('此视频已达到投币上限');
    const amount = el('select');
    amount.ariaLabel = '投币数量';
    amount.add(new Option('1 枚硬币','1'));
    if (maximum - coins >= 2) amount.add(new Option('2 枚硬币','2'));
    const body = promptAction('投币支持 UP 主','确认投币',signal,async () => {
      const multiply = Number(amount.value);
      await post('coin',{aid,multiply,select_like:0},signal);
      coins += multiply;
      coin.textContent = '已投 ' + coins + ' 币';
      coin.ariaPressed = 'true';
      toast('已投 ' + multiply + ' 枚硬币');
    });
    body.append(el('p','',info.title),amount,el('small','','将扣除当前账号的硬币，投币后不可撤销。'));
  },'pill coin');
  const favorite = control('收藏',signal,async () => {
    const {mid} = await request('/x/web-interface/nav',{},signal);
    const {list} = await request('/x/v3/fav/folder/created/list-all',{up_mid:mid,type:2,rid:aid},signal);
    if (signal.aborted) return;
    if (!list?.length) throw new Error('暂无可用收藏夹');
    const inputs = [];
    const body = promptAction('收藏到 B 站','保存更改',signal,async () => {
      const changed = inputs.filter(input=>input.checked !== input.defaultChecked);
      if (!changed.length) return;
      const fields = {rid:aid,type:2};
      for (const [key,add] of [['add_media_ids',true],['del_media_ids',false]]) {
        const ids = changed.filter(input=>input.checked === add).map(input=>input.value);
        if (ids.length) fields[key] = ids.join(',');
      }
      const saved = inputs.some(input=>input.checked);
      await post('save',fields,signal);
      favorite.ariaPressed = String(saved);
      favorite.textContent = saved ? '已收藏' : '收藏';
      toast('收藏夹已更新');
    });
    for (const folder of list) {
      const label = el('label');
      const input = el('input');
      input.type = 'checkbox';
      input.value = folder.id;
      input.defaultChecked = Number(folder.fav_state) === 1;
      inputs.push(input);
      label.append(input,folder.title);
      body.append(label);
    }
  },'pill favorite');
  for (const b of [like,coin,favorite]) b.ariaPressed = 'false';
  row.append(like,coin);
  if (opts.modules.fav !== false) row.append(favorite);
  if (opts.modules.later !== false) row.append(laterButton(aid,signal));
  const follow = followButton(owner.mid,info.is_followed,signal);
  if (owner.mid) panel.querySelector('.byline').append(follow);
  // Don't let a slow initial read overwrite a newer user choice.
  const touched = new Set();
  for (const b of [like,coin,favorite,follow]) b.addEventListener('click',()=>touched.add(b),{once:true});
  request('/x/web-interface/archive/relation',{aid},signal).then(state=>{
    if (signal.aborted) return;
    if (Number(state.like) && !touched.has(like)) { like.textContent = '已点赞'; like.ariaPressed = 'true'; }
    if (Number(state.favorite) && !touched.has(favorite)) { favorite.textContent = '已收藏'; favorite.ariaPressed = 'true'; }
    if (state.coin > 0 && !touched.has(coin)) {
      coins = Number(state.coin);
      coin.textContent = '已投 ' + coins + ' 币';
      coin.ariaPressed = 'true';
    }
    if (state.attention != null && !touched.has(follow)) follow.replaceWith(followButton(owner.mid,!!Number(state.attention),signal));
  }).catch(()=>{}); // Anonymous visitors may not have a relation record.
  if (opts.modules.danmaku !== false) row.append(control('发弹幕',signal,() => {
    const progress = Math.round(video.currentTime*1000);
    const input = el('input','field');
    input.placeholder = '输入弹幕内容';
    input.maxLength = 100;
    const mode = el('select');
    mode.ariaLabel = '弹幕位置';
    for (const [name,id] of [['滚动',1],['顶部',5],['底部',4]]) mode.add(new Option(name,id));
    const color = el('input');
    color.type = 'color';
    color.value = '#ffffff';
    color.ariaLabel = '弹幕颜色';
    const position = el('label','','位置');
    const tint = el('label','','颜色');
    position.append(mode);
    tint.append(color);
    const body = promptAction('发送弹幕 · ' + time(progress/1000),'发送弹幕',signal,async () => {
      const msg = input.value.trim();
      if (!msg) throw new Error('请输入弹幕');
      await post('danmaku',{type:1,oid:cid,pid:aid,msg,progress,color:parseInt(color.value.slice(1),16),fontsize:25,
        pool:0,mode:mode.value,rnd:Date.now()*1000,plat:1},signal);
      toast('弹幕已提交');
    });
    body.append(input,position,tint);
    input.focus();
  },'pill send-dm'));
  panel.append(row);
}
export function commentButton(oid,signal,item,root,video,refresh) {
  return control(item ? '回复' : '发评论',signal,() => {
    const input = el('textarea','field');
    input.placeholder = '友善交流';
    input.maxLength = 1000;
    input.rows = 4;
    // Tab-local only: never sync, share across threads, or submit on restore.
    const key = 'commentDraft:' + oid + ':' + (item?.rpid_str || item?.rpid || 0);
    const tools = el('div','draft-tools');
    const status = el('span');
    // A tab changing preferences cannot make a private edit persist later.
    let privateDraft = localStorage.privateMode === 'on';
    function save() {
      if (localStorage.privateMode === 'on') privateDraft = true;
      if (privateDraft) {
        status.textContent = input.value.length + '/1000 · 无痕模式不存草稿';
        return;
      }
      try {
        if (input.value) sessionStorage.setItem(key,input.value);
        else sessionStorage.removeItem(key);
        status.textContent = input.value.length + '/1000' + (input.value ? ' · 草稿仅存本标签页' : '');
      } catch { status.textContent = '草稿未保存'; }
    }
    try {
      if (!privateDraft) input.value = sessionStorage.getItem(key) || '';
    } catch { /* optional */ }
    input.oninput = save;
    save();
    tools.append(status);
    if (video) tools.append(button('插入时间',() => {
      const stamp = time(video.currentTime) + ' ';
      if (input.value.length - (input.selectionEnd-input.selectionStart) + stamp.length > input.maxLength) return;
      input.setRangeText(stamp,input.selectionStart,input.selectionEnd,'end');
      save();
      input.focus();
    },'insert-time'));
    tools.append(button('清空',()=>{ input.value = ''; save(); input.focus(); },'clear-draft'));
    const body = promptAction(item ? '回复 ' + (item.member?.uname || '用户') : '发表评论','发布',signal,async () => {
      const message = input.value.trim();
      if (!message) throw new Error('请输入评论');
      const fields = {type:1,oid,message,plat:1};
      if (item) {
        fields.parent = item.rpid_str || item.rpid;
        fields.root = root || fields.parent;
      }
      await post('comment',fields,signal);
      input.value = '';
      save();
      toast('已提交，通过审核后可见');
      refresh?.();
    });
    body.append(input,tools);
    input.focus();
  },'comment-write');
}
export function voteButton(oid,item,signal) {
  let liked = Number(item.action) === 1, n = Number(item.like || 0);
  const b = control(count(n)+' 赞',signal,async () => {
    await post('vote',{type:1,oid,rpid:item.rpid_str || item.rpid,action:liked ? 0 : 1},signal);
    n = Math.max(0,n+(liked ? -1 : 1));
    liked = !liked;
    b.ariaPressed = String(liked);
    b.title = liked ? '取消赞' : '赞同评论';
    b.textContent = count(n)+' 赞';
  },'comment-like');
  b.ariaPressed = String(liked);
  b.title = liked ? '取消赞' : '赞同评论';
  return b;
}
