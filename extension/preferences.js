// Only the settings page imports this module. Never clear a whole storage area:
// it can contain media handoffs, an update tab or unrelated local data.
export const defaults = {
  theme:'auto', compact:false, blocked:[], takeover:{}, modules:{},
  sidebarCollapsed:false, navOrder:[], hiddenNav:[], searchSuggestions:false, saveSearchHistory:true
};

export function clearCache() {
  for (const key of ['lastListing','listingCache']) sessionStorage.removeItem(key);
}

// Import and reset span two stores and (for takeover) the service worker.
// Snapshot only affected keys; roll back quota errors and rejected routes.
export function commit(changes,local = {},mergeGroup = null) {
  // Group switches update just one field. Serialize their read/modify/write
  // with imports and resets, including changes from a second settings tab.
  const run = () => write(changes,local,mergeGroup);
  return navigator.locks ? navigator.locks.request('light-settings',run) : run();
}

async function write(changes,local,mergeGroup) {
  const keys = Object.keys(changes);
  const area = chrome.storage.local;
  const before = keys.length ? await area.get(keys) : {};
  if (mergeGroup) changes = {[mergeGroup]:{...before[mergeGroup],...changes[mergeGroup]}};
  const changed = [];
  function put(key,value) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key,value);
  }
  const routes = async () => {
    if (changes.takeover && !await chrome.runtime.sendMessage('apply-routes')) throw new Error('接管规则应用失败');
  };
  let applied = false;
  try {
    for (const [key,value] of Object.entries(local)) {
      const old = localStorage.getItem(key);
      if (value === old) continue;
      put(key,value);
      changed.push([key,old]);
    }
    if (keys.length) {
      await area.set(changes);
      applied = true;
      await routes();
    }
    return changes;
  } catch (error) {
    // Undo only successful writes, in reverse quota order. A media tab may
    // have updated a record after we started applying the route rules.
    for (const [key,old] of changed.reverse()) {
      if (localStorage.getItem(key) === local[key]) put(key,old);
    }
    if (applied) {
      await area.remove(keys.filter(key => !Object.hasOwn(before,key)));
      await area.set(before);
      await routes();
    }
    throw error;
  }
}
