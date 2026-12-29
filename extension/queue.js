import {validId} from './catalog.js';

const queueOrder = /^(newest|oldest)(?::(batch|[a-f0-9]{12}))?$/;

// The saved list is newest-first. Never reverse it in storage or prefetch media.
export function ordered(items, order) {
  return queueOrder.exec(order)?.[1] === 'oldest' ? [...items].reverse() : items;
}

export function neighbors(items, id, order) {
  if (!queueOrder.test(order)) return null;
  const list = ordered(items, order);
  const index = list.findIndex(v => v.id === id);
  if (index < 0) return null;
  return {number:index + 1, total:list.length, prev:list[index-1], next:list[index+1]};
}

// Routes identify a known list, never an arbitrary storage key. Temporary
// queues stay in this tab when switching between app.html and player.html.
export function queueSnapshot(order) {
  const match = queueOrder.exec(order);
  if (!match) return null;
  const id = match[2];
  try {
    const source = !id ? {name:'清单',items:JSON.parse(localStorage.queue || '[]')}
      : id === 'batch' ? {name:'播放队列',items:JSON.parse(sessionStorage.batch || '[]')}
      : JSON.parse(localStorage.playlists || '[]').find(v => v.id === id);
    if (!Array.isArray(source?.items)) return null;
    return {name:source.name || '清单', key:!id ? 'queue' : id === 'batch' ? 'batch' : 'playlists',
      items:ordered(source.items.filter(v => validId(v?.id)), order)};
  } catch { return null; }
}

// Re-read on track changes, not on timeupdate. The current item is identified
// by BV rather than an array index, including after edits in another tab.
export function mountQueue(container, id, order, onMove, onExit, signal, onChange) {
  if (!order) return null;
  const initial = queueSnapshot(order);
  if (!initial?.items.some(v => v.id === id)) return null;
  const {key} = initial;
  let current;
  const bar = document.createElement('div');
  bar.className = 'queue-strip';
  const position = document.createElement('span');
  position.style.overflowWrap = 'anywhere';
  const picker = document.createElement('select');
  picker.ariaLabel = '跳至清单中的视频';
  picker.style.maxWidth = 'min(180px, 100%)';
  const items = () => queueSnapshot(order)?.items || [];
  function control(label, action) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = action;
    return button;
  }
  function play(item) {
    if (!item || signal.aborted || !bar.parentNode) return false;
    onMove({id:item.id, p:item.p || 1, list:order});
    return true;
  }
  function move(direction) {
    return play(neighbors(items(), id, 'newest')?.[direction]);
  }
  picker.onchange = () => play(items().find(v => v.id === picker.value));
  const prev = control('上一条', () => move('prev'));
  const next = control('下一条', () => move('next'));
  function exit() {
    if (!bar.parentNode) return;
    bar.remove();
    window.removeEventListener('storage', changed);
    onExit();
  }
  function update(snapshot) {
    current = snapshot && neighbors(snapshot.items, id, 'newest');
    if (!current) return exit();
    position.textContent = snapshot.name + ' ' + current.number + ' / ' + current.total;
    picker.replaceChildren(...snapshot.items.map((v,i) => new Option((i+1) + ' · ' + (v.title || v.id), v.id)));
    picker.value = id;
    prev.disabled = !current.prev;
    next.disabled = !current.next;
    prev.title = current.prev?.title || '';
    next.title = current.next?.title || '';
  }
  function changed(event) {
    if (event.key !== key && event.key !== null) return;
    update(queueSnapshot(order));
    if (current) onChange?.();
  }
  bar.append(position, picker, prev, next, control('退出清单', exit));
  container.append(bar);
  window.addEventListener('storage',changed,{signal});
  signal.addEventListener('abort', () => bar.remove(), {once:true});
  update(initial);
  return {order, move, exit, items, get current() { return current; }};
}
