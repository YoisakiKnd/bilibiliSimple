// The embedded UI only checks metadata. Only the dedicated, top-level
// development updater can request write access to an unpacked directory.
const repo = 'YoisakiKnd/bilibiliSimple';
export const api = 'https://api.github.com/repos/' + repo + '/releases';
export const releases = 'https://github.com/' + repo + '/releases';
function validVersion(value) {
  return typeof value === 'string' && /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(value) &&
    value.split('.').every(part => Number(part) <= 65535);
}

export function newer(candidate, current) {
  if (!validVersion(candidate) || !validVersion(current)) return false;
  const a = candidate.split('.').map(Number);
  const b = current.split('.').map(Number);
  for (let i=0;i<3;i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

export async function latestRelease() {
  const res = await fetch(api + '/latest',{
    credentials:'omit', referrerPolicy:'no-referrer', redirect:'error', cache:'no-store',
    signal:AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error('GitHub 请求失败（' + res.status + '）');
  const data = await res.json();
  const tag = data.tag_name;
  const value = typeof tag === 'string' && tag.startsWith('v') ? tag.slice(1) : '';
  if (data.draft || data.prerelease || !validVersion(value)) throw new Error('版本信息无效');
  const name = 'Bilibili-Simple-' + value + '.zip';
  const url = releases + '/download/' + tag + '/' + name;
  const asset = data.assets?.find(a => a.name === name && a.state === 'uploaded' && a.browser_download_url === url);
  if (!asset) throw new Error('新版安装包暂不可用');
  return {value,url,id:asset.id,digest:asset.digest,size:asset.size};
}

export async function stagedVersion() {
  const response = await fetch(chrome.runtime.getURL('manifest.json'),{cache:'no-store'});
  if (!response.ok) return null;
  const disk = await response.json();
  const active = chrome.runtime.getManifest();
  return disk.name === active.name && newer(disk.version,active.version) ? disk.version : null;
}
