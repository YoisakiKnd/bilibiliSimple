import {el, toast} from './ui.js';
import {features} from './features.js';

export function settings(main, opts, refreshNav) {
  const box = el('section','prefs workspace');
  main.append(box);
  const heading = el('div','heading');
  heading.append(el('h1','','偏好设置'));
  box.append(heading);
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
