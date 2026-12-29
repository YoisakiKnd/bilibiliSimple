// DmSegMobileReply: only progress, mode, color and plain text are used. Never
// interpret advanced positioning, actions, markup, or script danmaku.
export const SEGMENT_SECONDS = 360;
const maxBytes = 4 * 1024 * 1024;
const maxCues = 10000;
const decoder = new TextDecoder();

function cue(time, mode, color, text) {
  if (!Number.isFinite(time) || time < 0 || ![1,2,3,4,5].includes(mode)) return null;
  const message = text.trim().slice(0,120);
  if (!message) return null;
  return {time, mode, text:message, color:Number.isInteger(color) && color >= 0 && color <= 0xffffff
    ? '#' + color.toString(16).padStart(6,'0') : '#ffffff'};
}
export function cueFrom(fields, text) {
  const [time, mode, , color] = fields.split(',',4).map(Number);
  return cue(time,mode,color,text);
}

function invalid() { throw new Error('无法读取弹幕数据'); }

// Read bounded protobuf fields, skipping unknown values (including 64-bit IDs).
function* fields(bytes) {
  let pos = 0;
  function uint() {
    let value = 0;
    for (let shift = 0; shift <= 63; shift += 7) {
      if (pos === bytes.length) invalid();
      const b = bytes[pos++];
      if (shift === 63 && b > 1) invalid();
      value += (b & 127) * 2**shift;
      if (b < 128) return value;
    }
    invalid();
  }
  while (pos < bytes.length) {
    const key = uint();
    if (key < 8 || key > 0xffffffff) invalid();
    const type = key & 7;
    if (type === 0) yield [key >>> 3,uint()];
    else {
      if (![1,2,5].includes(type)) invalid();
      const length = type === 2 ? uint() : type === 1 ? 8 : 4;
      if (length > bytes.length - pos) invalid();
      if (type === 2) yield [key >>> 3,bytes.subarray(pos,pos+length)];
      pos += length;
    }
  }
}

export function decodeSegment(bytes) {
  if (bytes.length > maxBytes) invalid();
  const cues = [];
  let seen = 0;
  for (const [field,elem] of fields(bytes)) {
    // An explicit closed state is not a failed segment. Don't try XML.
    if (field === 2 && elem === 1) return [];
    if (field !== 1) continue;
    if (!(elem instanceof Uint8Array)) invalid();
    if (++seen > maxCues) continue;
    let progress = 0, mode, color = 0, message;
    for (const [key,value] of fields(elem)) {
      if (key === 2) progress = value;
      if (key === 3) mode = value;
      if (key === 5) color = value;
      if (key === 7) message = value;
    }
    if (!Number.isSafeInteger(progress) || !(message instanceof Uint8Array) || message.length > 2048) continue;
    const item = cue(progress/1000,mode,color,decoder.decode(message));
    if (item) cues.push(item);
  }
  return cues.sort((a,b) => a.time-b.time);
}

function readXML(bytes) {
  const xml = decoder.decode(bytes);
  if (xml.includes('<!DOCTYPE')) invalid();
  const doc = new DOMParser().parseFromString(xml,'text/xml');
  if (doc.documentElement.tagName !== 'i' || doc.querySelector('parsererror')) invalid();
  const cues = [];
  for (const d of doc.getElementsByTagName('d')) {
    const item = cueFrom(d.getAttribute('p') || '',d.textContent);
    if (item) cues.push(item);
    if (cues.length === maxCues) break;
  }
  return cues.sort((a,b) => a.time-b.time);
}

class Restricted extends Error {}

// Content-Length can be absent, or describe the compressed response. Stop
// reading once the decoded payload exceeds our per-request budget.
async function readBytes(res) {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const {value,done} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      invalid();
    }
    chunks.push(value);
  }
  if (chunks.length === 1) return chunks[0];
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk,offset);
    offset += chunk.length;
  }
  return bytes;
}
async function read(path,params,signal) {
  signal.throwIfAborted();
  const url = 'https://api.bilibili.com/x/' + path + '?' + new URLSearchParams(params);
  const res = await fetch(url,{credentials:'include',redirect:'error',
    signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
  if (res.status >= 400 && res.status < 500 && res.status !== 404) throw new Restricted('B 站限制了弹幕访问，请稍后再试');
  if (!res.ok) throw new Error('弹幕加载失败（' + res.status + '）');
  const bytes = await readBytes(res);
  signal.throwIfAborted();
  if (bytes[0] === 123 || res.headers.get('content-type')?.includes('json')) {
    const {code,message} = JSON.parse(decoder.decode(bytes));
    if (code && code !== -404) throw new Restricted(message || '弹幕访问受限');
    invalid();
  }
  return bytes;
}

export async function loadSegment(oid,index,signal) {
  try {
    const bytes = await read('v2/dm/web/seg.so',{type:1,oid,segment_index:index},signal);
    return {cues:decodeSegment(bytes),xml:false};
  } catch (e) {
    if (signal.aborted || e instanceof Restricted) throw e;
    // The public XML list is a sample for the whole part, not one segment.
    return {cues:readXML(await read('v1/dm/list.so',{oid},signal)),xml:true};
  }
}
