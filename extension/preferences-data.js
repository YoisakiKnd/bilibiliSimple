import {button, el, toast} from './ui.js';
import {buildBackup, maxBytes, parseBackup, reset, restore} from './data.js';
import {clearCache, commit} from './preferences.js';

// Native modal focus containment and Escape. Nothing is written until the
// final click; failed writes leave the preview open so the user can retry.
function confirm(box,title,hint,action,run) {
  const dialog = el('dialog','prefs-confirm');
  dialog.setAttribute('aria-labelledby','prefs-dialog-title');
  dialog.setAttribute('aria-describedby','prefs-dialog-detail');
  const label = el('h2','',title);
  label.id = 'prefs-dialog-title';
  const detail = el('p','',hint);
  detail.id = 'prefs-dialog-detail';
  const controls = el('div','actions');
  const content = el('div','preview');
  const error = el('p');
  error.setAttribute('role','alert');
  const cancel = button('取消',() => dialog.close(),'pill');
  const accept = button(action,async () => {
    cancel.disabled = accept.disabled = true;
    content.inert = true;
    try {
      const done = await run();
      dialog.close();
      if (dialog.isConnected) done?.();
    } catch {
      error.textContent = '未能完成。请检查本地存储空间和接管设置，再重试。';
    } finally {
      cancel.disabled = accept.disabled = false;
      content.inert = false;
    }
  },'pill accent confirm-action');
  controls.append(cancel,accept);
  dialog.append(label,detail,content,error,controls);
  dialog.oncancel = e => { if (cancel.disabled) e.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  box.append(dialog);
  dialog.showModal();
  return {content,accept};
}

function preview(box,data,refresh) {
  const {settings,player,history,lists} = data;
  const selection = {settings:true,history:true,lists:true};
  const {content,accept} = confirm(box,'导入预览','勾选的类别将完整替换本机数据，空列表也会覆盖。建议先导出备份，并暂停其他标签页的播放。',
    '确认导入',async () => {
      const changes = await restore(data,selection);
      return () => refresh(changes,'已导入所选数据');
    });
  function option(key,title,info) {
    const row = el('label');
    const text = el('span','',title);
    text.append(el('small','',info));
    const input = el('input');
    input.type = 'checkbox';
    input.name = 'restore-' + key;
    input.checked = true;
    input.onchange = () => {
      selection[key] = input.checked;
      accept.disabled = !Object.values(selection).some(Boolean);
    };
    row.append(text,input);
    content.append(row);
  }
  const routes = [['home','首页'],['search','搜索'],['watch','视频']].filter(([key]) => settings.takeover[key] !== false);
  option('settings','偏好与播放器设置',
    '接管：' + (routes.map(([,name]) => name).join('、') || '无') +
    ' · 无痕播放' + (player.privateMode === 'on' ? '开' : '关') +
    ' · 搜索历史' + (settings.saveSearchHistory ? '开' : '关') +
    ' · 在线建议' + (settings.searchSuggestions ? '开' : '关') +
    ' · 账号互动' + (settings.modules.interact === false ? '关' : '开') +
    ' · ' + settings.blocked.length + ' 条过滤词');
  option('history','播放记录','视频 ' + history.recent.length + ' · 只听 ' + history.historyList.length + ' · 直播 ' + history.liveHistory.length);
  option('lists','本地清单与常看','默认清单 ' + lists.queue.length + ' 条 · 自建清单 ' + lists.playlists.length + ' 份 · 常看直播 ' + lists.liveRooms.length + ' 间');
}

export function dataControls(box,refresh) {
  const tools = el('div','actions');
  const download = button('导出备份',async () => {
    download.disabled = true;
    try {
      const file = await buildBackup();
      const link = el('a');
      link.download = '轻站-' + new Date().toISOString().slice(0,10) + '.json';
      link.href = URL.createObjectURL(file);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href),30000);
    } catch { toast('导出失败，请检查本机数据、屏蔽词和备份大小'); }
    finally { download.disabled = false; }
  },'pill export-data');
  const file = el('input');
  file.type = 'file';
  file.accept = '.json,application/json';
  file.hidden = true;
  const upload = button('导入备份',() => file.click(),'pill import-data');
  file.onchange = async () => {
    const source = file.files[0];
    file.value = '';
    if (!source) return;
    if (source.size > maxBytes) return toast('备份不能超过 8 MiB');
    upload.disabled = true;
    let data;
    try {
      data = parseBackup(new TextDecoder('utf-8',{fatal:true}).decode(await source.arrayBuffer()));
    } catch { return toast('无效的轻站备份或版本不兼容，未做更改'); }
    finally {
      // A slow file read can blur the disabled button. Restore the opener
      // before showModal() captures its return target for Cancel and Escape.
      upload.disabled = false;
      if (box.isConnected && document.activeElement === document.body) upload.focus({preventScroll:true});
    }
    if (box.isConnected) preview(box,data,refresh);
  };
  tools.append(download,upload,file);
  box.append(el('strong','','备份与恢复'),el('p','','JSON 文件包含偏好、屏蔽词、播放记录、清单和常看直播，请妥善保存。不含登录凭据、搜索历史或更新授权。'),tools);
  const advanced = el('details','prefs-advanced');
  advanced.append(el('summary','','高级选项 · 清理与重置'));
  function clean(label,note,selector,action) {
    const row = el('div','prefs-clean');
    const control = button(label,() => confirm(box,label,note,'确认' + label,action),'pill ' + selector);
    row.append(el('small','',note),control);
    advanced.append(row);
  }
  clean('清理缓存','仅移除此标签的列表与滚动位置缓存，不影响记录、清单或浏览器缓存。','clear-cache',async () => {
    clearCache();
    toast('已清理当前标签的列表缓存');
  });
  clean('清空搜索历史','移除本机保存的搜索词，不会更改浏览器历史。','clear-search',async () => {
    localStorage.removeItem('searchHistory');
    toast('已清空本机搜索历史');
  });
  clean('清空播放记录','删除本机视频、只听、直播记录。保留清单、常看与云端记录。','clear-history',async () => {
    await commit({},{recent:null,historyList:null,liveHistory:null});
    toast('已清空本机播放记录');
  });
  clean('恢复默认设置','重置偏好和播放器，清空屏蔽词，重新开启全部接管、搜索历史，关闭无痕。保留清单与记录。','reset-settings',async () => {
    const changes = await reset();
    return () => refresh(changes,'已恢复默认设置');
  });
  box.append(advanced);
}
