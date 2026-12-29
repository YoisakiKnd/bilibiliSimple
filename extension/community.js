import {request} from './bili.js';
import {link, validId, normalize, filterVideos, playable} from './catalog.js';
import {el, anchor, button, card, count} from './ui.js';
import {followButton} from './interact.js';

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
  const box = el('section','profile surface');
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
    box.append(profile(user,'UID ' + user.mid + ' · Lv.' + user.level_info?.current_level + ' · 硬币 ' + user.money));
    links.append(anchor('我的空间',link('space',{mid:user.mid}),'pill accent'));
    for (const [key,title] of [['following','关注动态'],['fav','收藏夹'],['later','稍后再看'],['recent','播放记录']]) {
      if (opts.modules[key] !== false) links.append(anchor(title,'#'+key,'pill'));
    }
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
  if (validId(video?.bvid)) node.append(card(normalize({...video,author:author?.name,duration:video.duration_text}),opts));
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
  const uploads = space && r.order === 'uploads';
  let pageRoute = r;
  const handle = el('div');
  if (space) {
    main.append(handle);
    request('/x/web-interface/card',{mid:r.mid},signal).then(data => {
      if (signal.aborted) return;
      const user = data.card;
      const head = profile(user,'UID ' + r.mid + ' · ' + count(data.follower ?? user.fans ?? 0) + ' 粉丝 · ' + count(data.archive_count || 0) + ' 投稿');
      if (opts.modules.interact !== false) head.append(followButton(r.mid,data.following,signal));
      handle.replaceChildren(head);
      document.title = user.name + ' · 轻站';
    }).catch(()=>{handle.textContent = 'UID ' + r.mid + ' · 暂时无法获取 UP 主资料';});
  }
  const loading = el('p','notice','正在读取…');
  main.append(loading);
  let items,more,offset;
  try {
    if (uploads) {
      try {
        const data = await request('/x/space/arc/search',{mid:r.mid,pn:r.page,ps:20,order:'pubdate'},signal);
        items = playable((data.list?.vlist || []).map(v=>({...v,duration:v.length})));
        more = r.page*20 < data.page?.count;
      } catch (e) {
        if (signal.aborted) return;
        loading.before(el('p','sources notice','投稿列表暂不可用（' + e.message + '），下方显示最近的视频动态。'));
        pageRoute = {...r,page:1,offset:'',order:''};
      }
    }
    const first = space && !mixed && !pageRoute.offset;
    if (!items && first && lastVideos?.mid === r.mid && Date.now() < lastVideos.expires) {
      ({items,more,offset} = lastVideos);
    }
    if (!items) {
      const params = {offset:pageRoute.offset};
      if (space) params.host_mid = r.mid;
      if (!mixed) params.type = 'video';
      const data = await request('/x/polymer/web-dynamic/v1/feed/' + (space ? 'space' : 'all'),params,signal);
      offset = data.offset;
      more = data.has_more && !!offset && offset !== pageRoute.offset;
      items = data.items || [];
      if (!mixed) items = items.flatMap(post=>{
        const v = post.modules?.module_dynamic?.major?.archive;
        return validId(v?.bvid) ? [normalize({...v,author:post.modules.module_author?.name,mid:r.mid,duration:v.duration_text})] : [];
      });
      if (first && items.length && !signal.aborted) lastVideos = {mid:r.mid,items,more,offset,expires:Date.now()+60000};
    }
  } catch (e) {
    if (!signal.aborted) loading.replaceChildren(e.message + ' ',button('重试',retry,'pill'));
    return;
  }
  if (signal.aborted) return;
  const nodes = mixed ? items.map(p=>postNode(p,opts)).filter(Boolean) : filterVideos(items,opts.blocked).map(v=>card(v,opts));
  const list = el('div',mixed ? 'timeline workspace' : 'grid');
  list.append(...nodes);
  loading.replaceWith(list);
  if (!nodes.length) main.append(el('p','notice','本页暂无可显示的内容'));
  if (more || pageRoute.page > 1) main.append(pager(pageRoute,{more,offset}));
}
