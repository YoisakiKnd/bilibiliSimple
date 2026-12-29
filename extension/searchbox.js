import {navigate} from './navigation.js';
import {el, icon} from './ui.js';
import {searchTarget} from './searchbox-input.js';

function historyItems(opts) {
  if (!opts.saveSearchHistory || localStorage.privateMode === 'on') return [];
  try {
    const items = JSON.parse(localStorage.searchHistory || '[]');
    return items.filter(item => typeof item === 'string' && item.trim() && item.length <= 100).slice(0,20);
  } catch { return []; }
}
function save(items) {
  try {
    if (items.length) localStorage.searchHistory = JSON.stringify(items.slice(0,20));
    else localStorage.removeItem('searchHistory');
  } catch { /* Search also works without storage space. */ }
}

async function suggest(term, signal) {
  const params = new URLSearchParams({term,main_ver:'v1',highlight:'0'});
  const response = await fetch('https://s.search.bilibili.com/main/suggest?' + params, {
    credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal
  });
  if (!response.ok) return [];
  const data = await response.json();
  const tags = data.result?.tag || data.tag;
  if (!Array.isArray(tags)) return [];
  return tags.slice(0,6).map(tag => tag?.value).filter(word => typeof word === 'string' && word.trim() && word.length <= 100);
}

export function searchBox(form, opts) {
  const query = form.querySelector('#query');
  const popup = form.querySelector('#search-menu');
  let timer, request, selected;
  function cancel() {
    clearTimeout(timer);
    request?.abort();
    request = null;
  }
  function close() {
    cancel();
    selected = null;
    popup.hidden = true;
    popup.replaceChildren();
    query.ariaExpanded = 'false';
    query.removeAttribute('aria-activedescendant');
  }
  function action(label, cls, fn) {
    const button = el('button',cls,label);
    button.type = 'button';
    button.onclick = fn;
    return button;
  }
  function submit(text, type) {
    const target = searchTarget(text,opts,type);
    if (!target) {
      query.focus();
      draw();
      return;
    }
    const {keyword,href} = target;
    if (keyword && keyword.length <= 100 && opts.saveSearchHistory && localStorage.privateMode !== 'on') {
      save([keyword,...historyItems(opts).filter(item => item !== keyword)]);
    }
    close();
    document.activeElement.blur();
    if (href.startsWith('#')) navigate(href);
    else top.location.href = href;
  }
  function remove(item) {
    save(item ? historyItems(opts).filter(word => word !== item) : []);
    query.focus();
    draw();
  }
  function draw(suggestions = []) {
    popup.replaceChildren();
    selected = null;
    query.removeAttribute('aria-activedescendant');
    const word = query.value.trim();
    const target = searchTarget(word,opts);
    const terms = historyItems(opts).filter(item => item.toLowerCase().includes(word.toLowerCase()));
    if (word && !target) popup.append(el('div','search-hint','仅支持 B 站视频、空间、直播、搜索或 b23.tv 短链接'));
    if (word && target?.keyword === word) {
      const types = el('div','search-types');
      for (const [type,label] of [['video','视频'],['user','用户'],['live','直播']]) {
        if (type === 'live' && opts.modules.live === false) continue;
        const tab = action(label,'',() => submit(word,type));
        tab.prepend(icon(type === 'video' ? 'play' : type));
        types.append(tab);
      }
      popup.append(types);
    }
    function row(item, recent) {
      const line = el('div','search-row');
      const option = action('', 'search-option', () => submit(item));
      option.setAttribute('role','option');
      option.append(icon(recent ? 'recent' : 'search'),el('span','',item));
      line.append(option);
      if (recent) {
        const del = action('×','search-delete',() => remove(item));
        del.ariaLabel = '删除记录：' + item;
        line.append(del);
      }
      popup.append(line);
    }
    for (const item of new Set(suggestions)) {
      if (!terms.includes(item) && item !== word && searchTarget(item,opts)?.keyword === item) row(item,false);
    }
    if (terms.length) {
      const heading = el('div','search-hint','搜索历史');
      heading.append(action('清空','search-clear',() => remove()));
      popup.append(heading);
      for (const item of terms) row(item,true);
    }
    popup.querySelectorAll('.search-option').forEach((option,i) => {option.id = 'search-item-' + i;});
    popup.hidden = !popup.childElementCount;
    query.ariaExpanded = String(!popup.hidden);
  }
  function online(word) {
    return opts.searchSuggestions && localStorage.privateMode !== 'on' &&
      document.activeElement === query && !document.hidden && query.value.trim() === word;
  }
  function update() {
    cancel();
    draw();
    const word = query.value.trim();
    if (!online(word) || !word || word.length > 60 || /[:/@?#\\]|\.\w/.test(word) || searchTarget(word,opts)?.keyword !== word) return;
    timer = setTimeout(async () => {
      if (!online(word)) return;
      const controller = new AbortController();
      request = controller;
      const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(4500)]);
      const items = await suggest(word,signal).catch(() => []);
      if (controller.signal.aborted || !online(word) || selected) return;
      if (items.length) draw(items);
      else {
        // Without CORS or during rate limits, match only already-visible cards.
        const cards = document.querySelectorAll('main .grid .card :is(h3,.author)');
        const matches = [...cards].map(node => node.textContent).filter(text =>
          text.length <= 100 && text.toLowerCase().includes(word.toLowerCase()));
        if (matches.length) draw([...new Set(matches)].slice(0,5));
      }
    },350);
  }
  query.onfocus = () => draw();
  query.onclick = () => { if (popup.hidden) draw(); };
  query.addEventListener('compositionstart',close);
  query.oninput = event => { if (!event.isComposing) update(); };
  query.addEventListener('compositionend',update);
  form.addEventListener('focusout', event => { if (!form.contains(event.relatedTarget)) close(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) close(); });
  window.addEventListener('storage', event => {
    if (event.key === 'privateMode' || event.key === 'searchHistory' || event.key === null) close();
  });
  form.onsubmit = event => {
    event.preventDefault();
    if (selected) selected.click();
    else submit(query.value);
  };
  query.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && selected) {
      event.preventDefault();
      selected.click();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      query.blur();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (popup.hidden) draw();
    const items = [...popup.querySelectorAll('.search-option')];
    if (!items.length) return;
    event.preventDefault();
    const i = items.indexOf(selected);
    if (selected) {
      selected.classList.remove('selected');
      selected.ariaSelected = 'false';
    }
    selected = items[event.key === 'ArrowDown' ? (i+1)%items.length : i <= 0 ? items.length-1 : i-1];
    selected.classList.add('selected');
    selected.ariaSelected = 'true';
    query.setAttribute('aria-activedescendant',selected.id);
    selected.scrollIntoView({block:'nearest'});
  };
  window.addEventListener('keydown', event => {
    if (event.key !== '/' || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        event.target.isContentEditable || event.target.matches('input,select,textarea') || document.querySelector('dialog[open],.stage.expanded')) return;
    event.preventDefault();
    query.focus();
    query.select();
  });
  return value => {
    close();
    if (value != null) query.value = value;
  };
}
