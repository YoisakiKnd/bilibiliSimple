// Never infer entitlement from accept_quality: only returned, playable tracks
// are selectable. Keep the signatures and prefer conventional CDN mirrors.
export function sources(track,format = 'dash') {
  const backups = track.backupUrl || track.backup_url;
  const regular = new Set(), alternate = new Set();
  for (const raw of [track.baseUrl || track.base_url || track.url,...(Array.isArray(backups) ? backups : [])]) {
    try {
      const url = new URL(raw);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password) continue;
      if (!url.port && /^[a-z0-9.-]+\.bilivideo\.(com|cn|net)$/.test(url.hostname)) {
        url.protocol = 'https:';
        regular.add(url.href);
      } else if (url.protocol === 'https:' && alternate.size < 3) {
        const edgePort = url.port === '8082' || url.port === '4483';
        // Only bilivideo is covered by host_permissions for DASH fetches.
        // Additional playurl.durl mirrors are native video.src targets only.
        const mcdn = edgePort && /^[a-z0-9-]+\.mcdn\.bilivideo\.cn$/.test(url.hostname);
        const native = format === 'mp4' && (
          (!url.port && /^upos-[a-z0-9-]+\.solseed\.cn$/.test(url.hostname)) ||
          (edgePort && /^[a-z0-9-]+\.edge\.mountaintoys\.cn$/.test(url.hostname)));
        if (mcdn || native) alternate.add(url.href);
      }
    } catch { /* an invalid primary need not discard a valid backup */ }
    if (regular.size === 3) break;
  }
  return [...regular,...alternate].slice(0,3);
}

const qualityNames = {6:'240P',16:'360P',32:'480P',64:'720P',74:'720P 60帧',80:'1080P',
  112:'1080P+',116:'1080P 60帧',120:'4K',125:'HDR',126:'杜比视界',127:'8K'};
export function levelName(data,id) {
  const index = data.accept_quality?.indexOf(Number(id));
  return data.accept_description?.[index] || qualityNames[id] || '画质 ' + id;
}

function tracks(rows,kind,supported) {
  const results = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !/^[1-9]\d{0,5}$/.test(row.id)) continue;
    const codecs = row.codecs || '';
    const family = kind === 'audio' ? /^mp4a\.[\d.]+$/i.test(codecs) && 'aac'
      : /^avc[13]\.[a-f0-9]+$/i.test(codecs) ? 'avc'
      : /^(hev1|hvc1)\.[a-z0-9.]+$/i.test(codecs) ? 'hevc'
      : /^av01\.[a-z0-9.]+$/i.test(codecs) && 'av1';
    const mime = kind + '/mp4; codecs="' + codecs + '"';
    const base = row.SegmentBase || row.segment_base;
    const init = /^0-(\d+)$/.exec(base?.Initialization || base?.initialization);
    const range = /^(\d+)-(\d+)$/.exec(base?.indexRange || base?.index_range);
    if (!family || !init || !range || +init[1] >= +range[1] || +range[1] >= +range[2] ||
        +range[2] >= 1024*1024 || !supported(mime)) continue;
    const urls = sources(row);
    if (!urls.length) continue;
    results.push({id:Number(row.id),family,mime,urls,initEnd:+init[1],indexStart:+range[1],indexEnd:+range[2],
      bandwidth:Number(row.bandwidth),width:row.width,height:row.height,rate:row.frameRate || row.frame_rate});
  }
  return results.sort((a,b)=>b.id-a.id);
}

export function renditions(dash,supported = type => MediaSource.isTypeSupported(type)) {
  return {video:tracks(dash?.video,'video',supported),
    audio:tracks(dash?.audio,'audio',supported).sort((a,b)=>b.bandwidth-a.bandwidth)};
}

async function score(track,capabilities) {
  const fallback = {avc:3,hevc:2,av1:1}[track.family];
  if (!capabilities) return fallback;
  const [fps,scale=1] = String(track.rate).split('/');
  try {
    const result = await capabilities.decodingInfo({type:'media-source',video:{contentType:track.mime,
      width:track.width,height:track.height,bitrate:track.bandwidth,framerate:fps/scale}});
    if (!result.supported) return 0;
    return fallback + (result.smooth ? 8 : 0) + (result.powerEfficient ? 4 : 0);
  } catch { return fallback; }
}

export async function choose({video,audio},qn,aid,codec,capabilities = globalThis.navigator?.mediaCapabilities) {
  if (!audio.length || !video.length) return null;
  const level = video.find(v=>v.id <= qn) || video.at(-1);
  const choices = video.filter(v=>v.id === level.id);
  let selected = choices.find(v=>v.family === codec) || choices[0];
  if (choices.length > 1 && !choices.some(v=>v.family === codec)) {
    const scores = await Promise.all(choices.map(track=>score(track,capabilities)));
    selected = choices[scores.indexOf(Math.max(...scores))];
  }
  return [selected,audio.find(a=>a.id === Number(aid)) || audio[0]];
}
