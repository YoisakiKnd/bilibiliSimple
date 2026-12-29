export async function request(path, params, signal) {
  const response = await fetch('https://api.bilibili.com' + path + '?' + new URLSearchParams(params), {
    credentials: 'include', signal
  });
  if (response.status === 412) throw new Error('B 站暂时拒绝了请求。请先访问一次原版 B 站或登录，再回来重试。');
  if (response.status === 429) throw new Error('B 站暂时限制了访问，请稍后再试或切换到原版');
  if (!response.ok) throw new Error('B 站请求失败（' + response.status + '）');
  let result;
  try { result = await response.json(); }
  catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('B 站未返回可用数据，请稍后再试或在原版查看');
  }
  if (result.code === -101) throw new Error('请在原版 B 站登录后重试');
  if (result.code === -352 || result.code === -799) throw new Error('B 站暂时限制了访问，请稍后再试或切换到原版');
  if (result.code !== 0 || !result.data) throw new Error(result.message || 'B 站暂未返回数据');
  return result.data;
}

export function parseInput(input) {
  const match = input.trim().match(/^(?:https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/)?(BV[\da-zA-Z]{10}|av\d+)\/?(?:\?([^#]*))?(?:#.*)?$/i);
  if (!match) throw new Error('请粘贴 B 站普通视频的完整链接、BV 号或 av 号');
  const q = new URLSearchParams(match[2]);
  return {id: match[1], p: Number(q.get('p')) || 1, t: Number(q.get('t')) || 0};
}

export async function videoInfo(id, signal) {
  const query = /^av/i.test(id) ? {aid: id.slice(2)} : {bvid: id};
  const info = await request('/x/web-interface/view', query, signal);
  if (!info.pages?.length || info.redirect_url) throw new Error('暂不支持此类视频，请返回原网页播放');
  return { id: info.bvid, title: info.title, author: info.owner?.name || '哔哩哔哩',
    pages: info.pages.map(({cid, part}) => ({cid, part})) };
}

export async function audioSources(bvid, cid, signal) {
  const {dash} = await request('/x/player/playurl', { bvid, cid, fnval: 16, fnver: 0, fourk: 1 }, signal);
  const tracks = (dash?.audio || []).filter(a => !a.codecs || a.codecs.startsWith('mp4a'));
  tracks.sort((a, b) => b.bandwidth - a.bandwidth);
  const sources = new Set();
  for (const a of tracks) {
    for (const raw of [a.baseUrl || a.base_url, ...(a.backupUrl || a.backup_url || [])]) {
      if (!raw) continue;
      const url = new URL(raw);
      if (!/^https?:$/.test(url.protocol) || !/\.bilivideo\.(com|cn|net)$/.test(url.hostname)) continue;
      url.protocol = 'https:';
      sources.add(url.href);
    }
  }
  if (!sources.size) throw new Error('没有可用的独立音轨，请返回原网页播放');
  return [...sources];
}
