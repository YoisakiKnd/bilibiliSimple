import {request} from './bili.js';
import {link, validId, normalize, filterVideos, cover} from './catalog.js';
import {el, anchor, button, card, count, toast} from './ui.js';
import {followButton} from './interact.js';
import {navigate} from './navigation.js';
import {following} from './library.js';
import {choice,searchBox,sources} from './library-controls.js';
import {uploadOrders,uploads,roomInfo,collections} from './library-space.js';

function photo(raw,avatar=false) {
  if (!raw) return;
  try {
    const u = new URL(raw,'https://www.bilibili.com');
    if (!/^https?:$/.test(u.protocol) || !u.hostname.endsWith('.hdslb.com')) return;
    const src = 'https://' + u.hostname + u.pathname.split('@')[0];
    const image = el('img');
    image.loading = 'lazy';
    image.alt = avatar ? '' : '动态图片';
    image.src = src + (avatar ? '@96w.webp' : '@360w.webp');
    if (avatar) return image;
    const a = anchor('',src);
    a.target = '_blank';
    a.rel = 'noopener';
    a.append(image);
    return a;
  } catch { return; }
}
function profile(user,summary) {
  const box = el('section','profile surface library-profile');
  const avatar = photo(user.face,true);
  if (avatar) box.append(avatar);
  const text = el('div');
  text.append(el('h2','',user.name || user.uname),el('small','',summary));
  if (user.sign) text.append(el('p','',user.sign));
  box.append(text);
  return box;
}
async function account(main,opts,signal,retry) {
  const user = await request('/x/web-interface/nav',{},signal).catch(e=>({error:e.message}));
  if (signal.aborted) return;
  const box = el('div','workspace');
  const links = el('div','actions');
  if (!user.isLogin) {
    const login = anchor('登录 B 站','https://passport.bilibili.com/login','pill accent');
    login.target = '_blank';
    login.rel = 'noopener';
    box.append(el('p','sources',user.error || '请先在原版 B 站登录'));
    links.append(login,button('刷新登录状态',retry,'pill'));
  } else {
    const level = user.level_info || {};
    const stats = ['UID ' + user.mid,'Lv.' + (level.current_level ?? '–'),'硬币 ' + (user.money ?? '–')];
    if (user.vipStatus === 1 || user.vip?.status === 1) stats.push('大会员');
    const head = profile(user,stats.join(' · '));
    const details = head.querySelector('div');
    if (level.current_exp != null && Number(level.next_exp) > 0) {
      details.append(el('p','library-subtle','升级经验 ' + level.current_exp + ' / ' + level.next_exp));
    }
    const show = button('关注与粉丝',async () => {
      show.disabled = true;
      try {
        const stat = await request('/x/web-interface/nav/stat',{},signal);
        if (!signal.aborted) show.replaceWith(el('small','','关注 ' + count(stat.following) + ' · 粉丝 ' + count(stat.follower) + ' · 动态 ' + count(stat.dynamic_count)));
      } catch (e) {
        if (!signal.aborted) toast(e.message);
        show.disabled = false;
      }
    },'pill');
    head.append(show);
    box.append(head);
    links.append(anchor('我的空间',link('space',{mid:user.mid}),'pill accent'));
    for (const [key,title] of [['following','关注动态'],['fav','收藏夹'],['later','稍后再看'],['recent','播放记录'],['queue','本地清单']]) {
      if (opts.modules[key] !== false) links.append(anchor(title,'#'+key,'pill'));
    }
    if (opts.modules.live !== false) links.append(anchor('关注的直播','#live?order=following','pill'));
    links.append(button('刷新登录状态',retry,'pill'));
  }
  box.append(links);
  main.append(box);
}
function postNode(post,opts,nested=false) {
  const author = post.modules?.module_author;
  const content = post.modules?.module_dynamic;
  const major = content?.major;
  const desc = content?.desc?.text || major?.opus?.summary?.text || major?.article?.title || '';
  const video = major?.archive;
  const words = [author?.name,desc,video?.title].join(' ').toLowerCase();
  if (opts.blocked.some(word=>words.includes(word.toLowerCase()))) return;
  const node = el('article',nested ? 'repost' : 'post surface');
  const head = el('div','actions');
  if (author?.mid) head.append(anchor(author.name,link('space',{mid:author.mid})));
  if (author?.pub_ts) head.append(el('small','',new Date(author.pub_ts*1000).toLocaleString()));
  if (post.id_str) {
    const source = anchor('原动态 ↗','https://t.bilibili.com/' + encodeURIComponent(post.id_str));
    source.target = '_blank';
    source.rel = 'noopener';
    head.append(source);
  }
  node.append(head);
  if (desc) node.append(el('p','',desc));
  if (validId(video?.bvid)) node.append(card(normalize({...video,mid:author?.mid,author:author?.name,duration:video.duration_text}),opts));
  const pics = major?.draw?.items || major?.opus?.pics || [];
  if (pics.length) {
    const grid = el('div','post-images');
    for (const item of pics.slice(0,9)) {
      const image = photo(item.src || item.url);
      if (image) grid.append(image);
    }
    node.append(grid);
  }
  if (post.orig && !nested) {
    const original = postNode(post.orig,opts,true);
    if (original) node.append(original);
  }
  if (node.childElementCount === 1) node.append(el('p','','此动态类型需在原站查看'));
  return node;
}
function roomEntry(mid,data,signal) {
  const entry = roomInfo(data);
  if (entry) return anchor(entry.online ? '正在直播' : '直播间',link('live',{room:entry.room}),'pill');
  const show = button('查看直播间',async () => {
    show.disabled = true;
    try {
      const info = await request('/x/space/acc/info',{mid},signal);
      if (signal.aborted) return;
      const room = roomInfo(info);
      if (room) navigate(link('live',{room:room.room}));
      else show.textContent = '暂无直播间';
    } catch (e) {
      if (!signal.aborted) {
        show.replaceWith(anchor('原版空间 ↗','https://space.bilibili.com/'+mid,'pill'));
        toast(e.message);
      }
    }
  },'pill');
  return show;
}
function authorPicker(tabs,r,authors,signal) {
  if (r.mid && !authors.has(r.mid)) authors.set(r.mid,'UID ' + r.mid);
  const picker = choice('按 UP 主筛选',[['','全部 UP 主'],...authors],r.mid,mid => {
    navigate(link('following',{...(r.order ? {order:r.order} : {}),...(mid ? {mid} : {})}));
  });
  const more = button('更多 UP 主',async () => {
    more.disabled = true;
    try {
      const data = await request('/x/polymer/web-dynamic/v1/portal',{},signal);
      if (signal.aborted) return;
      const before = picker.length;
      for (const user of data.up_list || []) {
        const mid = String(user.mid);
        if (!/^[1-9]\d{0,19}$/.test(mid) || authors.has(mid)) continue;
        picker.add(new Option(user.uname || user.name || mid,mid));
        authors.set(mid,user.uname);
      }
      if (before === picker.length) toast('暂时没有更多活跃 UP 主');
      more.remove();
      picker.focus();
    } catch (e) {
      if (!signal.aborted) toast(e.message);
      more.disabled = false;
    }
  },'pill');
  tabs.append(picker,more);
}
function collectionCard(r,folder) {
  const href = link('space',{mid:r.mid,order:'collections',folder:folder.id});
  const a = anchor('',href,'card');
  const thumb = el('div','thumb');
  const src = cover(folder.cover);
  if (src) {
    const image = el('img');
    image.loading = 'lazy';
    image.alt = '';
    image.src = src;
    thumb.append(image);
  } else thumb.textContent = '合集';
  if (folder.total) thumb.append(el('span','duration',folder.total + ' 条视频'));
  a.append(thumb,el('h3','',folder.title));
  return a;
}

// Keep only one first page of normalized public video cards in this tab.
// Avoid re-requesting the same feed on a quick tab switch or uploads error.
let lastVideos;
export async function community(main,r,opts,signal,pager,retry) {
  if (r.name === 'account') return account(main,opts,signal,retry);
  if (r.users) {
    const data = await request('/x/web-interface/search/type',{search_type:'bili_user',keyword:r.keyword,page:r.page},signal);
    if (signal.aborted) return;
    const list = el('div','workspace');
    for (const user of data.result || []) {
      if (!user.mid) continue;
      const name = String(user.uname || '').replace(/<\/?em\b[^>]*>/gi,'');
      const row = profile({...user,name,face:user.upic,sign:user.usign},count(user.fans || 0)+' 粉丝 · '+count(user.videos || 0)+' 投稿');
      const href = link('space',{mid:user.mid});
      row.querySelector('h2').replaceChildren(anchor(name,href));
      row.append(anchor('进空间',href,'pill'));
      list.append(row);
    }
    if (!list.childElementCount) list.textContent = '没有找到匹配的用户';
    main.append(list);
    if (r.page>1 || r.page<data.numPages) main.append(pager(r,{more:r.page<data.numPages}));
    return;
  }
  const space = r.name === 'space';
  const mixed = r.order === 'all';
  let pageRoute = r;
  const options = [['','视频动态'],['all','全部动态']];
  if (space) options.push(['uploads','最新投稿'],['collections','合集与列表']);
  const tabs = sources(options.map(([key,title]) => [key,title,link(r.name,{...(r.mid ? {mid:r.mid} : {}),...(key ? {order:key} : {})})]),r.order);
  const handle = el('div');
  if (space) {
    main.append(handle);
    request('/x/web-interface/card',{mid:r.mid},signal).then(data => {
      if (signal.aborted) return;
      const user = data.card;
      const head = profile(user,'UID ' + r.mid + ' · ' + count(data.follower ?? user.fans ?? 0) + ' 粉丝 · ' + count(data.archive_count || 0) + ' 投稿');
      const description = user.Official?.title || user.official_verify?.desc;
      if (description) head.querySelector('div').append(el('p','library-subtle',description));
      if (opts.modules.live !== false) head.append(roomEntry(r.mid,data,signal));
      if (opts.modules.interact !== false) head.append(followButton(r.mid,data.following,signal));
      handle.replaceChildren(head);
      document.title = user.name + ' · 轻站';
    }).catch(()=>{handle.textContent = 'UID ' + r.mid + ' · 暂时无法获取 UP 主资料';});
  } else tabs.append(button('刷新',retry,'pill'));
  main.append(tabs);
  const loading = el('p','notice','正在读取…');
  main.append(loading);
  let items,more,offset;
  try {
    if (!space) {
      const data = await following(r,signal);
      if (signal.aborted) return;
      authorPicker(tabs,r,data.authors,signal);
      ({items,more,offset} = data);
    } else if (r.order === 'collections') {
      const data = await collections(r,signal);
      if (signal.aborted) return;
      if (data.folders) {
        const grid = el('div','grid library-collections');
        grid.append(...data.folders.map(folder => collectionCard(r,folder)));
        loading.replaceWith(grid);
        if (!data.folders.length) main.append(el('p','notice','暂无公开合集或列表'));
        if (data.more || r.page > 1) main.append(pager(r,data));
        return;
      }
      ({items,more} = data);
      if (data.title) loading.before(el('h2','sources',data.title));
    } else if (r.order === 'uploads') {
      const go = (keyword,folder) => navigate(link('space',{mid:r.mid,order:'uploads',folder,...(keyword ? {keyword} : {})}));
      const sort = choice('投稿排序',uploadOrders,r.folder,value => go(r.keyword,value));
      const tools = el('div','library-tools actions');
      tools.append(searchBox('搜索 TA 的投稿',r.keyword,value => go(value,sort.value)),sort);
      loading.before(tools);
      try {
        ({items,more} = await uploads(r,signal));
      } catch (e) {
        if (signal.aborted) return;
        const hint = r.keyword ? '仅在最近一页视频动态中筛选，未应用投稿排序。' : '下方显示最近的视频动态。';
        loading.before(el('p','sources notice','投稿列表暂不可用（' + e.message + '），' + hint));
        pageRoute = {...r,page:1,offset:'',order:'',keyword:'',folder:''};
      }
    }
    const first = space && !mixed && !pageRoute.offset;
    if (!items && first && lastVideos?.mid === r.mid && Date.now() < lastVideos.expires) {
      ({items,more,offset} = lastVideos);
    }
    if (!items) {
      const params = {offset:pageRoute.offset,host_mid:r.mid};
      if (!mixed) params.type = 'video';
      const data = await request('/x/polymer/web-dynamic/v1/feed/space',params,signal);
      offset = data.offset;
      more = data.has_more && !!offset && offset !== pageRoute.offset;
      items = data.items || [];
      if (!mixed) items = items.flatMap(post=>{
        const v = post.modules?.module_dynamic?.major?.archive;
        const author = post.modules?.module_author;
        return validId(v?.bvid) ? [normalize({...v,author:author?.name,mid:r.mid,pubdate:author?.pub_ts,duration:v.duration_text})] : [];
      });
      if (first && items.length && !signal.aborted) lastVideos = {mid:r.mid,items,more,offset,expires:Date.now()+60000};
    }
  } catch (e) {
    if (!signal.aborted) loading.replaceChildren(e.message + ' ',button('重试',retry,'pill'),
      anchor('前往原版 ↗',document.querySelector('#original').href,'pill'));
    return;
  }
  if (signal.aborted) return;
  if (pageRoute !== r && r.keyword) {
    const word = r.keyword.trim().toLowerCase();
    items = items.filter(v => v.title.toLowerCase().includes(word));
    more = false;
  }
  const nodes = mixed ? items.map(p=>postNode(p,opts)).filter(Boolean) : filterVideos(items,opts.blocked).map(v=>card(v,opts));
  const list = el('div',mixed ? 'timeline workspace' : 'grid');
  list.append(...nodes);
  loading.replaceWith(list);
  if (!nodes.length) main.append(el('p','notice','本页暂无可显示的内容'));
  if (more || pageRoute.page > 1) main.append(pager(pageRoute,{more,offset}));
}
