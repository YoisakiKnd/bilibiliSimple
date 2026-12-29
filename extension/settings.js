import {anchor, button, el, toast} from './ui.js';
import {features} from './features.js';
import {latestRelease, newer, releases, stagedVersion} from './updates.js';

function updatePanel(box) {
  const current = chrome.runtime.getManifest().version;
  const panel = el('section','surface updates');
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
  box.append(panel);
  staged(); // Local file only; never poll GitHub or restart a running player.
}

export function settings(main, opts, refreshNav) {
  const box = el('section','prefs workspace');
  main.append(box);
  const heading = el('div','heading');
  heading.append(el('h1','','偏好设置'));
  box.append(heading);
  updatePanel(box);
  function group(title, hint) {
    if (title) box.append(el('h2','',title),el('p','',hint));
    const section = el('section','surface');
    box.append(section);
    return section;
  }
  let section = group();
  function field(label, hint, input) {
    const row = el('label');
    const text = el('div','',label);
    if (hint) text.append(el('small','',hint));
    row.append(text, input);
    section.append(row);
  }
  function toggle(group, key, label, hint) {
    const input = el('input');
    input.type = 'checkbox';
    input.name = key;
    input.checked = group ? opts[group][key] !== false : opts[key];
    input.onchange = async () => {
      input.disabled = true;
      const prop = group || key;
      const old = opts[prop];
      opts[prop] = group ? {...old,[key]:input.checked} : input.checked;
      try {
        await chrome.storage.local.set({[prop]:opts[prop]});
        if (group === 'takeover' && !await chrome.runtime.sendMessage('apply-routes')) throw new Error();
        document.body.classList.toggle('compact',opts.compact);
        refreshNav();
        toast('设置已保存');
      } catch {
        opts[prop] = old;
        input.checked = !input.checked;
        await chrome.storage.local.set({[prop]:old});
        toast('无法应用设置，请重试');
      } finally { input.disabled = false; }
    };
    field(label,hint,input);
  }
  const theme = el('select');
  for (const [id,label] of [['auto','跟随系统'],['light','浅色'],['dark','深色']]) theme.add(new Option(label,id));
  theme.value = opts.theme;
  theme.onchange = () => {
    document.documentElement.dataset.theme = opts.theme = theme.value;
    chrome.storage.local.set({theme:opts.theme});
  };
  field('外观','',theme);
  toggle(null,'compact','紧凑布局','缩小视频卡片，单屏展示更多内容');
  const list = el('textarea','field');
  list.placeholder = '用逗号或换行分隔';
  list.value = opts.blocked.join('，');
  list.onchange = async () => {
    opts.blocked = [...new Set(list.value.split(/[，,\n]/).map(x => x.trim()).filter(Boolean))];
    await chrome.storage.local.set({blocked:opts.blocked});
    toast('已更新过滤词');
  };
  field('过滤关键词','按标题和 UP 主名称过滤推荐、热门、动态及搜索结果',list);
  section = group('自动接管','访问以下网址时打开轻站。可用右上角的「原版 B 站」临时返回。');
  toggle('takeover','home','首页','www.bilibili.com');
  toggle('takeover','search','搜索结果','search.bilibili.com');
  toggle('takeover','watch','普通视频','www.bilibili.com/video/');
  section = group('可选模块','关闭不需要的入口。个人数据只在打开相应页面时读取。');
  for (const [id,feature] of Object.entries(features)) {
    if (!feature.required) toggle('modules', id, feature.label, feature.hint);
  }
}
