import {anchor, button, el, toast} from './ui.js';
import {features, navigation} from './features.js';
import {commit, defaults} from './preferences.js';
import {dataControls} from './preferences-data.js';
import {latestRelease, newer, releases, stagedVersion} from './updates.js';

// Wait for the settings-only layout before exposing clickable controls.
const css = el('link');
css.rel = 'stylesheet';
css.href = 'settings.css';
await new Promise(resolve => {
  css.onload = css.onerror = resolve;
  document.head.append(css);
});

// These two preferences also change from other tabs, outside chrome.storage.
window.addEventListener('storage',event => {
  if (event.key !== 'privateMode' && event.key !== 'continuousFeed') return;
  const input = document.querySelector('.prefs input[name="' + event.key + '"]');
  if (input) input.checked = event.newValue === 'on';
});

function updatePanel(panel) {
  const current = chrome.runtime.getManifest().version;
  panel.classList.add('updates');
  const row = el('div','actions');
  const actions = el('div','actions');
  const message = el('div');
  message.setAttribute('role','status');
  const manage = button('插件内更新',async () => {
    const tab = await chrome.tabs.getCurrent();
    await chrome.tabs.create({url:chrome.runtime.getURL('upgrade.html'),openerTabId:tab.id});
  },'pill accent manage-update');
  function external(title,url) {
    const a = anchor(title,url);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  const check = button('检查更新',async () => {
    check.disabled = true;
    message.textContent = '正在检查…';
    try {
      if (await staged()) return;
      const latest = await latestRelease();
      if (newer(latest.value,current)) {
        message.replaceChildren('发现新版本 v' + latest.value + ' · ',external('下载安装包',latest.url));
      } else message.textContent = '当前已是最新版本。';
    } catch { message.textContent = '检查失败，请稍后重试或查看发布页。'; }
    finally { check.disabled = false; }
  },'pill check-update');
  async function staged() {
    const next = await stagedVersion().catch(() => null);
    if (!next || !panel.isConnected) return false;
    const apply = button('确认重新加载',async () => {
      apply.disabled = true;
      try {
        const tab = await chrome.tabs.getCurrent();
        await chrome.storage.local.set({updateTab:{id:tab.id,expires:Date.now()+60000}});
        chrome.runtime.reload();
      } catch {
        message.textContent = '请在 chrome://extensions/ 手动重新加载轻站。';
      }
    },'pill accent apply-update');
    actions.replaceChildren(apply);
    message.textContent = '已准备好 v' + next + '。重新加载会中断其他轻站标签页的播放，请先听完或暂停，再确认。';
    return true;
  }
  actions.append(external('发布页',releases + '/latest'),check,manage);
  row.append(el('strong','','轻站 v' + current),actions);
  panel.append(row,el('small','','按需检查 GitHub。插件内更新需要授权当前安装目录，确认安装后才会重新加载。'),message);
  staged(); // Local file only; never poll GitHub or restart a running player.
}

function shortcuts(box) {
  const rows = [
    ['/', '聚焦搜索框'],['↑ ↓  /  Enter  /  Esc','选择、打开或收起搜索建议'],
    ['空格','播放或暂停'],['← →','视频跳转 5 秒，只听跳转 15 秒'],
    ['↑ ↓  /  M','调整视频音量 / 静音'],['Shift + ← →','视频、只听上一集 / 下一集'],
    ['D  /  F','视频弹幕 / 全屏'],['W  /  Esc','进入 / 退出网页全屏'],
    ['Alt + Shift + L','工具栏操作，Mac 用 Option 代替 Alt']
  ];
  for (const [keys,description] of rows) {
    const row = el('div','prefs-key');
    row.append(el('span','',description),el('kbd','',keys));
    box.append(row);
  }
}

function manageNav(panel,opts,save) {
  const details = el('details','prefs-advanced');
  const rows = el('div');
  details.append(el('summary','','高级选项 · 侧栏排序与显隐'),
    el('p','','在组内调整顺序。隐藏入口不关闭模块；已关闭的模块不会显示在侧栏。'),rows);
  panel.append(details);
  function draw() {
    rows.replaceChildren();
    const order = opts.navOrder ?? [];
    const groups = Object.entries(navigation).map(([name,ids]) => [name,[...new Set([...order.filter(id => ids.includes(id)),...ids])]]);
    for (const [name,ids] of groups) {
      rows.append(el('h3','',name));
      ids.forEach((id,index) => {
        const {label,required} = features[id];
        const row = el('div','prefs-order');
        row.append(el('span','',label));
        if (!required) {
          const visible = !(opts.hiddenNav ?? []).includes(id);
          const toggle = button(visible ? '显示' : '隐藏',async () => {
            const hidden = opts.hiddenNav ?? [];
            if (await save({hiddenNav:visible ? [...hidden,id] : hidden.filter(key => key !== id)})) {
              draw();
              rows.querySelector('[data-show="' + id + '"]').focus();
            }
          },'pill');
          toggle.dataset.show = id;
          toggle.ariaLabel = '在侧栏显示' + label;
          toggle.ariaPressed = String(visible);
          row.append(toggle);
        }
        for (const [step,title] of [[-1,'上移'],[1,'下移']]) {
          const move = button(step < 0 ? '↑' : '↓',async () => {
            const next = index + step;
            [ids[index],ids[next]] = [ids[next],ids[index]];
            if (await save({navOrder:groups.flatMap(([,keys]) => keys)})) {
              draw();
              const buttons = rows.querySelectorAll('[data-move="' + id + '"]');
              const same = buttons[step < 0 ? 0 : 1];
              (same.disabled ? [...buttons].find(b => !b.disabled) : same).focus();
            } else [ids[index],ids[next]] = [ids[next],ids[index]];
          },'pill');
          move.dataset.move = id;
          move.title = move.ariaLabel = title + label;
          move.disabled = !ids[index + step];
          row.append(move);
        }
        rows.append(row);
      });
    }
  }
  details.ontoggle = () => { if (details.open) draw(); };
}

export function settings(main, opts, refreshNav) {
  const box = el('section','prefs workspace');
  const heading = el('div','heading');
  heading.append(el('h1','','偏好设置'),el('small','','自动保存到此浏览器'));
  const nav = el('div','prefs-nav');
  nav.setAttribute('role','navigation');
  nav.ariaLabel = '设置分组';
  box.append(heading,nav);
  main.append(box);
  function jump(target) {
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'start'});
  }
  function group(id,title,hint) {
    const section = el('section','prefs-section');
    const head = el('div','prefs-head');
    const label = el('h2','',title);
    label.tabIndex = -1;
    label.id = 'prefs-' + id;
    const target = button(title,() => jump(label));
    target.setAttribute('aria-controls',label.id);
    nav.append(target);
    const up = button('回到顶部 ↑',() => {
      nav.firstElementChild.focus({preventScroll:true});
      window.scrollTo(0,0);
    });
    head.append(label,up);
    section.setAttribute('aria-labelledby',label.id);
    section.append(head);
    if (hint) section.append(el('p','',hint));
    const panel = el('div','surface');
    section.append(panel);
    box.append(section);
    return panel;
  }
  function sync(changes) {
    Object.assign(opts,changes);
    document.documentElement.dataset.theme = opts.theme;
    document.body.classList.toggle('compact',opts.compact);
    if (box.isConnected) refreshNav();
  }
  async function save(changes,local,mergeGroup) {
    try {
      sync(await commit(changes,local,mergeGroup));
      toast('设置已保存');
      return true;
    } catch {
      toast('无法应用设置，请重试');
      return false;
    }
  }
  let section = group('appearance','外观与浏览');
  function field(label,hint,input) {
    const row = el('label');
    const text = el('span','',label);
    if (hint) text.append(el('small','',hint));
    row.append(text,input);
    section.append(row);
  }
  function toggle(group,key,label,hint) {
    const input = el('input');
    input.type = 'checkbox';
    input.name = key;
    const local = group === 'local';
    input.checked = local ? localStorage.getItem(key) === 'on' : group ? opts[group][key] !== false : opts[key] ?? defaults[key];
    input.onchange = async () => {
      const checked = input.checked;
      const ok = local ? await save({},{[key]:checked ? 'on' : 'off'}) :
        await save(group ? {[group]:{[key]:checked}} : {[key]:checked},undefined,group);
      if (!ok) input.checked = !checked;
    };
    field(label,hint,input);
  }
  const theme = el('select');
  theme.name = 'theme';
  for (const [id,label] of [['auto','跟随系统'],['light','浅色'],['dark','深色']]) theme.add(new Option(label,id));
  theme.value = opts.theme;
  theme.onchange = async () => { if (!await save({theme:theme.value})) theme.value = opts.theme; };
  field('外观','',theme);
  toggle(null,'compact','紧凑布局','缩小视频卡片，单屏展示更多内容');
  toggle(null,'sidebarCollapsed','折叠侧栏','在宽屏下只显示导航图标');
  toggle('local','continuousFeed','连续加载','到达列表底部时自动加载，最多追加两页');
  const list = el('textarea','field');
  list.name = 'blocked';
  list.placeholder = '用逗号或换行分隔';
  list.value = opts.blocked.join('，');
  list.onchange = async () => {
    const blocked = [...new Set(list.value.split(/[，,\n]/).map(x => x.trim()).filter(Boolean))];
    if (blocked.length > 500 || blocked.some(word => word.length > 200)) {
      toast('最多 500 条过滤词，每条不超过 200 字，未做更改');
    } else await save({blocked});
    list.value = opts.blocked.join('，');
  };
  field('过滤关键词','按标题和 UP 主名称过滤推荐、热门、动态及搜索结果',list);

  section = group('privacy','隐私与搜索','这些选项只影响轻站，不会阻止浏览器保存历史或 B 站处理访问请求。');
  toggle('local','privateMode','无痕播放','不新增视频、只听、直播和搜索记录，暂停在线建议。保留已有记录与手动保存的清单。');
  toggle(null,'saveSearchHistory','保存搜索历史','在本机保留最近 20 条搜索词');
  toggle(null,'searchSuggestions','在线搜索建议','输入时向 B 站发送关键词以获取建议');

  section = group('takeover','自动接管','访问以下网址时打开轻站。可用右上角的「原版 B 站」临时返回。');
  toggle('takeover','home','首页','www.bilibili.com');
  toggle('takeover','search','搜索结果','search.bilibili.com');
  toggle('takeover','watch','普通视频','www.bilibili.com/video/');

  section = group('modules','可选模块','关闭不需要的入口。个人数据只在打开相应页面时读取。');
  const groups = Object.groupBy(Object.keys(features).filter(id => !features[id].required),id => features[id].group || '播放页');
  for (const [title,ids] of Object.entries(groups)) {
    section.append(el('h3','',title));
    for (const id of ids) toggle('modules',id,features[id].label,features[id].hint);
  }
  manageNav(section,opts,save);

  section = group('data','本地数据');
  section.classList.add('prefs-data');
  dataControls(section,(changes,message) => {
    sync(changes);
    box.remove();
    settings(main,opts,refreshNav);
    jump(main.querySelector('#prefs-data'));
    toast(message);
  });
  shortcuts(group('keys','快捷键','播放快捷键请在播放器页面使用，输入文字时不触发。'));
  updatePanel(group('updates','版本与更新'));
}
