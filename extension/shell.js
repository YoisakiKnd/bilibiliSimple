import {parseInput} from './bili.js';
import {embedded, navigate, setLink} from './navigation.js';
import {pages, navigation as groups} from './features.js';
import {link, liveRoom, original} from './catalog.js';
import {$, el, icon, anchor} from './ui.js';

export const opts = await chrome.storage.local.get({takeover:{}, modules:{}, theme:'auto', compact:false, blocked:[]});
function appearance() {
  document.documentElement.dataset.theme = opts.theme;
  document.body.classList.toggle('compact', opts.compact);
  const theme = $('.prefs select');
  const compact = $('.prefs input[name=compact]');
  if (theme) theme.value = opts.theme;
  if (compact) compact.checked = opts.compact;
}
appearance();
chrome.storage.local.onChanged.addListener(changes => {
  if (!changes.theme && !changes.compact) return;
  if (changes.theme) opts.theme = changes.theme.newValue ?? 'auto';
  if (changes.compact) opts.compact = changes.compact.newValue ?? false;
  appearance();
});

// Static extension markup only. No page or API strings are interpolated here.
document.body.insertAdjacentHTML('afterbegin', `
  <header>
    <a class="logo" href="#home" aria-label="轻站首页"><svg viewBox="0 0 36 36"><rect x="1" y="1" width="34" height="34" rx="11"/><path d="m14 11 11 7-11 7z"/></svg>轻站</a>
    <form role="search"><input id="query" type="search" autocomplete="off" placeholder="搜索视频、用户或粘贴 BV 号" aria-label="搜索视频或用户" required><button aria-label="搜索"></button></form>
    <div class="tools"><a id="original" title="原版 B 站">原版 B 站</a><a href="#settings" title="设置" aria-label="设置"></a></div>
  </header>
  <aside><nav aria-label="主导航"></nav></aside>
`);
const query = $('#query');
export function navigation(r) {
  query.value = r.keyword || '';
  $('#original').href = original(r);
  $('.tools a:last-child').ariaCurrent = r.name === 'settings' ? 'page' : null;
  const nav = $('nav');
  nav.replaceChildren();
  for (const [title, group] of Object.entries(groups)) {
    const section = el('section');
    section.append(el('small','',title));
    for (const name of group) {
      if (opts.modules[name] === false) continue;
      const item = anchor(pages[name], link(name));
      if (r.name === name) item.setAttribute('aria-current', 'page');
      item.prepend(icon(name));
      section.append(item);
    }
    if (section.childElementCount > 1) nav.append(section);
  }
  const login = anchor('我的账号', '#account', 'login');
  login.prepend(icon('user'));
  if (r.name === 'account') login.ariaCurrent = 'page';
  nav.append(login);
}
$('header form button').append(icon('search'));
setLink($('.logo'), '#home');
setLink($('.tools a:last-child'), '#settings');
if (embedded) $('#original').target = '_top';
$('.tools a:last-child').append(icon('settings'));
$('#original').append(icon('external'));
$('header form').onsubmit = event => {
  event.preventDefault();
  const keyword = query.value.trim();
  if (!keyword) return query.focus();
  const room = liveRoom(keyword);
  if (room && keyword.includes('/') && opts.modules.live !== false) return navigate(link('live',{room}));
  try {
    const data = parseInput(keyword);
    if (opts.takeover.watch === false) top.location.href = original({...data, name:'watch'});
    else navigate(link('watch', data));
  } catch {
    if (opts.takeover.search === false) top.location.href = original({name:'search', keyword, page:1});
    else navigate(link('search', {keyword}));
  }
};
window.addEventListener('keydown', e => {
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.target.matches('input,select,textarea') && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    query.focus();
    query.select();
  }
});
