// The saved list is newest-first. Never reverse it in storage or prefetch media.
export function ordered(items, order) {
  return order === 'oldest' ? [...items].reverse() : items;
}

export function neighbors(items, id, order) {
  if (order !== 'newest' && order !== 'oldest') return null;
  const list = ordered(items, order);
  const index = list.findIndex(v => v.id === id);
  if (index < 0) return null;
  return {number:index + 1, total:list.length, prev:list[index-1], next:list[index+1]};
}

// Re-read on track changes, not on timeupdate. The current item is identified
// by BV rather than an array index, including after edits in another tab.
export function mountQueue(container, id, order, onMove, onExit, signal) {
  if (!order) return null;
  const context = () => neighbors(JSON.parse(localStorage.queue || '[]'), id, order);
  const initial = context();
  if (!initial) return null;
  const bar = document.createElement('div');
  bar.className = 'queue-strip';
  const position = document.createElement('span');
  function control(label, action) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = action;
    return button;
  }
  function move(direction) {
    const item = context()?.[direction];
    if (!item || signal.aborted) return false;
    onMove({id:item.id, p:item.p || 1, list:order});
    return true;
  }
  const prev = control('上一条', () => move('prev'));
  const next = control('下一条', () => move('next'));
  function exit() {
    bar.remove();
    window.removeEventListener('storage', changed);
    onExit();
  }
  function update(current) {
    if (!current) return exit();
    position.textContent = '清单 ' + current.number + ' / ' + current.total;
    prev.disabled = !current.prev;
    next.disabled = !current.next;
    prev.title = current.prev?.title || '';
    next.title = current.next?.title || '';
  }
  function changed(event) {
    if (event.key === 'queue' || event.key === null) update(context());
  }
  bar.append(position, prev, next, control('退出清单', exit));
  container.append(bar);
  window.addEventListener('storage',changed,{signal});
  signal.addEventListener('abort', () => bar.remove(), {once:true});
  update(initial);
  return {order, move, exit};
}
