import {link} from './catalog.js';
import {navigate} from './navigation.js';
import {el,button,anchor,listen,toast} from './ui.js';
import {choice} from './library-controls.js';
import {playlists,deleteList,nameList,editList,moveItem,mergeItems} from './library-lists.js';

function prompt(title,submit,save) {
  const modal = el('dialog','surface confirm-action library-dialog');
  modal.ariaLabel = title;
  const form = el('form');
  const fields = el('div','confirm-fields');
  const actions = el('div','actions');
  const feedback = el('p','notice library-alert');
  feedback.role = 'status';
  const cancel = button('取消',() => modal.close(),'pill');
  cancel.type = 'button';
  actions.append(cancel,el('button','pill accent confirm',submit));
  form.append(el('h2','',title),fields,feedback,actions);
  form.onsubmit = event => {
    event.preventDefault();
    try { save(); modal.close(); }
    catch (error) { feedback.textContent = error.message; }
  };
  modal.append(form);
  // A route change removes this dialog with the rest of the active page.
  document.querySelector('main').append(modal);
  modal.onclose = () => modal.remove();
  modal.showModal();
  return fields;
}
function nameField(value = '') {
  const input = el('input','field');
  input.ariaLabel = input.placeholder = '清单名称';
  input.value = value;
  input.maxLength = 32;
  return input;
}
export function saveToList(items) {
  let lists;
  try { lists = playlists(); }
  catch { return toast('无法读取本地清单，请检查备份'); }
  const target = choice('目标清单',[['new','＋ 新建清单'],...lists.map(l => [l.id,l.name]),['','默认清单']],lists[0]?.id || 'new');
  const name = nameField();
  function update() { name.hidden = target.value !== 'new'; }
  target.onchange = update;
  update();
  const fields = prompt('保存到本地清单 · ' + items.length + ' 条','保存',() => {
    if (target.value === 'new') nameList(name.value,'',items);
    else editList(target.value,current => mergeItems(current,items));
    toast('已存入本地清单，重复视频保留原位置');
    window.dispatchEvent(new Event('library-lists'));
  });
  fields.append(target,name);
  (name.hidden ? target : name).focus();
}
export function queueControls(main,r,refresh) {
  const bar = el('div','actions library-tools');
  let lists;
  try { lists = playlists(); }
  catch { return main.append(el('p','sources library-alert','无法读取其他清单，默认清单仍可使用。请检查备份。')); }
  const current = lists.find(l => l.id === r.folder);
  const open = folder => navigate(link('queue',folder ? {folder} : {}));
  const folders = choice('本地清单',[['','默认清单'],...lists.map(l => [l.id,l.name])],r.folder,open);
  function edit(list) {
    const input = nameField(list?.name);
    const fields = prompt(list ? '重命名清单' : '新建本地清单','保存',() => {
      const id = nameList(input.value,list?.id);
      if (list) refresh(); else open(id);
    });
    fields.append(input);
    input.select();
  }
  bar.append(folders,button('新建清单',() => edit(),'pill new-list'));
  if (current) {
    bar.append(button('重命名',() => edit(current),'pill'),button('删除清单',() => {
      const fields = prompt('删除本地清单？','确认删除',() => { deleteList(current.id); open(''); });
      fields.append(el('p','','「' + current.name + '」内的书签将一并删除，不影响其他清单。'));
    },'pill library-alert'));
  }
  main.append(bar);
}
export function queueOrder(r,data) {
  return choice('清单顺序',[['newest','最新加入在前'],['oldest','最早加入在前']],data.order,order => {
    navigate(link('queue',{order,...(r.folder ? {folder:r.folder} : {})}));
  });
}
export function playback(items,opts,list) {
  const actions = el('div','actions library-play');
  if (!items.length) return actions;
  const start = {id:items[0].id,p:items[0].p || 1,list:list || 'newest:batch'};
  function run(audio) {
    if (!list) {
      // A temporary selection belongs only to this tab. Never overwrite queue.
      try { sessionStorage.batch = JSON.stringify(items.map(({id,p,title,author,pic,duration}) => ({id,p,title,author,pic,duration}))); }
      catch { return toast('无法保存临时播放清单，请减少选择后重试'); }
    }
    if (audio) listen(start).catch(() => toast('无法切换到只听模式'));
    else navigate(link('watch',start));
  }
  if (opts.modules.listen !== false) actions.append(button('只听连播',() => run(true),'pill listen-all'));
  if (opts.takeover.watch !== false) actions.append(list ? anchor('顺序播放',link('watch',start),'pill accent play-all') :
    button('顺序播放',() => run(false),'pill accent play-all'));
  return actions;
}
export function check(label,checked,onChange) {
  const box = el('label','library-pick');
  const input = el('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.onchange = () => onChange(input.checked);
  box.append(input,label);
  return box;
}
export function arrange(bar,r,data,v,refresh) {
  const index = data.all.indexOf(v);
  for (const [delta,label] of [[-1,'上移'],[1,'下移']]) {
    const action = button(label,() => {
      try {
        editList(r.folder,items => moveItem(items,v.id,r.order === 'oldest' ? -delta : delta));
        refresh();
      } catch (e) { toast(e.message); }
    });
    action.disabled = !data.all[index+delta];
    bar.append(action);
  }
}
export function removeSelected(r,items,refresh) {
  const ids = new Set(items.map(v => v.id));
  prompt('从该清单移除 ' + ids.size + ' 条视频？','确认移除',() => {
    editList(r.folder,list => list.filter(v => !ids.has(v.id)));
    refresh();
  });
}
