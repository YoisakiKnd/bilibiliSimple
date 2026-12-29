import {embedded, setLink, trackListing} from './navigation.js';
import {pages, visibleNavigation} from './features.js';
import {link, original} from './catalog.js';
import {$, el, icon, anchor} from './ui.js';
import {searchBox} from './searchbox.js';

const defaults = {
  takeover:{}, modules:{}, theme:'auto', compact:false, blocked:[], sidebarCollapsed:false,
  navOrder:[], hiddenNav:[], searchSuggestions:false, saveSearchHistory:true
};
export const opts = await chrome.storage.local.get(defaults);

// Static extension markup only. No page or API strings are interpolated here.
document.body.insertAdjacentHTML('afterbegin', `
  <header>
    <div class="brand">
      <button id="sidebar-toggle" aria-controls="sidebar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg></button>
      <a class="logo" href="#home" aria-label="轻站首页">轻站</a>
    </div>
    <form role="search">
      <input id="query" type="search" role="combobox" aria-autocomplete="list" aria-controls="search-menu" aria-expanded="false"
        autocomplete="off" placeholder="搜索视频、用户、直播或粘贴链接" aria-label="搜索视频、用户或直播" required>
      <kbd aria-hidden="true">/</kbd>
      <button aria-label="搜索"></button>
      <div id="search-menu" role="listbox" aria-label="搜索建议与历史" hidden></div>
    </form>
    <div class="tools">
      <a id="original" title="原版 B 站" aria-label="原版 B 站">原版 B 站</a>
      <a class="quick-account" href="#account" title="我的账号" aria-label="我的账号"></a>
      <a href="#settings" title="设置" aria-label="设置"></a>
    </div>
  </header>
  <aside id="sidebar"><nav aria-label="主导航"></nav></aside>
`);
const toggle = $('#sidebar-toggle');
const resetSearch = searchBox($('header form'),opts);
$('header form button').append(icon('search'));
setLink($('.logo'), '#home');
for (const name of ['account','settings']) {
  const item = $('.tools a[href="#' + name + '"]');
  setLink(item, '#' + name);
  item.append(icon(name === 'account' ? 'user' : 'settings'));
}
if (embedded) $('#original').target = '_top';
$('#original').append(icon('external'));

let active;
function sidebar() {
  const nav = $('#sidebar nav');
  nav.replaceChildren();
  function item(name) {
    const a = anchor(pages[name],link(name));
    if (active === name) a.ariaCurrent = 'page';
    a.title = a.ariaLabel = pages[name];
    a.prepend(icon(name === 'account' ? 'user' : name));
    return a;
  }
  for (const [title,group] of visibleNavigation(opts)) {
    const section = el('section');
    section.append(el('small','',title),...group.map(item));
    nav.append(section);
  }
  const login = item('account');
  login.className = 'login';
  nav.append(login);
  const current = nav.querySelector('[aria-current]');
  if (current && !toggle.offsetWidth) nav.parentElement.scrollLeft = current.offsetLeft - 16;
}
export function navigation(r) {
  trackListing(r,opts);
  active = r.name;
  resetSearch(r.keyword || '');
  $('#original').href = original(r);
  for (const item of document.querySelectorAll('.tools a:not(#original)')) {
    item.ariaCurrent = item.hash === '#' + active ? 'page' : null;
  }
  sidebar();
}

function appearance() {
  document.documentElement.dataset.theme = opts.theme;
  document.body.classList.toggle('compact',opts.compact);
  document.body.classList.toggle('rail-mini',opts.sidebarCollapsed);
  toggle.ariaExpanded = String(!opts.sidebarCollapsed);
  toggle.title = toggle.ariaLabel = opts.sidebarCollapsed ? '展开侧栏' : '收起侧栏';
  const theme = $('.prefs select[name=theme]') || $('.prefs select');
  if (theme) theme.value = opts.theme;
  for (const name of ['compact','sidebarCollapsed','searchSuggestions','saveSearchHistory']) {
    const input = $('.prefs input[name=' + name + ']');
    if (input) input.checked = opts[name];
  }
}
appearance();
toggle.onclick = () => chrome.storage.local.set({sidebarCollapsed:!opts.sidebarCollapsed});
chrome.storage.local.onChanged.addListener(changes => {
  for (const key of Object.keys(defaults)) {
    if (changes[key]) opts[key] = changes[key].newValue ?? defaults[key];
  }
  if (changes.theme || changes.compact || changes.sidebarCollapsed || changes.searchSuggestions || changes.saveSearchHistory) appearance();
  if (changes.modules || changes.hiddenNav || changes.navOrder) sidebar();
  if (changes.modules || changes.searchSuggestions || changes.saveSearchHistory) resetSearch();
});
