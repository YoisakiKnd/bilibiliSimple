import {button, el} from './ui.js';

const decoder = new TextDecoder();
export function packet(op,body='') {
  const payload = new TextEncoder().encode(body);
  const bytes = new Uint8Array(16+payload.length);
  const head = new DataView(bytes.buffer);
  head.setUint32(0,bytes.length);
  head.setUint16(4,16);
  head.setUint16(6,1);
  head.setUint32(8,op);
  head.setUint32(12,1);
  bytes.set(payload,16);
  return bytes;
}
// Limit decompression and render only normal text messages, never HTML,
// gift effects or other room events. Protocol v2 uses zlib-compressed batches.
export async function packets(bytes,receive,nested=false) {
  if (bytes.byteLength > 1024*1024) return;
  const head = new DataView(bytes);
  for (let pos=0;pos+16<=bytes.byteLength;) {
    const len = head.getUint32(pos), start = head.getUint16(pos+4);
    const version = head.getUint16(pos+6), op = head.getUint32(pos+8);
    if (start < 16 || start > len || pos+len > bytes.byteLength) return;
    const body = bytes.slice(pos+start,pos+len);
    pos += len;
    if (version === 2 && !nested) {
      const reader = new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
      const chunks = [];
      let n = 0;
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        n += value.length;
        if (n > 1024*1024) return reader.cancel();
        chunks.push(value);
      }
      await packets(await new Blob(chunks).arrayBuffer(),receive,true);
    } else if (version <= 1 && (op === 5 || op === 8)) {
      const data = JSON.parse(decoder.decode(body));
      if (op === 8) receive({connected:data.code === 0});
      else if (data.cmd?.split(':')[0] === 'DANMU_MSG' && typeof data.info?.[1] === 'string') {
        receive({nickname:data.info[2]?.[1],text:data.info[1]});
      }
    }
  }
}
export function chat(side,room,signal,api) {
  const box = el('div','watch-pane live-chat');
  const head = el('div','actions');
  const status = el('small','','正在连接…');
  const rows = el('div');
  const blocked = (localStorage.dmWords || '').split(/[，,\n]/).map(s=>s.trim().toLowerCase()).filter(Boolean);
  const add = ({nickname,text}) => {
    if (!text || blocked.some(word=>text.toLowerCase().includes(word))) return;
    const follow = box.scrollTop + box.clientHeight >= box.scrollHeight - 45;
    const line = el('p');
    line.append(el('strong','',nickname || '观众'),text);
    rows.append(line);
    if (rows.childElementCount > 80) rows.firstChild.remove();
    if (follow) box.scrollTop = box.scrollHeight;
  };
  const recent = button('刷新最近弹幕',async () => {
    recent.disabled = true;
    try {
      const data = await api('messages',signal,room);
      rows.replaceChildren();
      for (const row of (data.room || []).slice(-40)) add(row);
      status.textContent = rows.childElementCount ? '最近弹幕 · 非实时' : '暂无可显示的弹幕';
    } catch (e) { if (!signal.aborted) status.textContent = e.message; }
    finally { recent.disabled = false; }
  },'pill');
  recent.hidden = true;
  head.append(status,recent);
  box.append(head,rows);
  side.append(box);
  let channel;
  function connect() {
    channel?.abort();
    if (document.hidden || signal.aborted) return;
    channel = new AbortController();
    const scope = AbortSignal.any([signal,channel.signal]);
    status.textContent = '正在连接…';
    recent.hidden = true;
    function fallback() {
      if (scope.aborted) return;
      channel.abort();
      status.textContent = '实时弹幕暂不可用';
      recent.hidden = false;
      if (!rows.childElementCount) recent.click();
    }
    api('chat',scope,room).then(data=>{
      const host = data.host_list?.find(item=>/^[\w.-]+\.bilibili\.com$/i.test(item.host) && Number(item.wss_port) === 443);
      if (!host || !data.token) return fallback();
      const ws = new WebSocket('wss://'+host.host+'/sub');
      ws.binaryType = 'arraybuffer';
      let beat;
      const timeout = setTimeout(fallback,9000);
      scope.addEventListener('abort',()=>{
        clearTimeout(timeout);
        clearInterval(beat);
        ws.onclose = ws.onmessage = ws.onopen = null;
        ws.close();
      },{once:true});
      ws.onclose = fallback;
      ws.onopen = () => ws.send(packet(7,JSON.stringify({roomid:Number(room),uid:0,protover:2,platform:'web',type:2,key:data.token})));
      ws.onmessage = e => packets(e.data,item=>{
        if (scope.aborted) return;
        if (item.connected === false) return fallback();
        if (!item.connected) return add(item);
        clearTimeout(timeout);
        status.textContent = '实时弹幕';
        if (!beat) beat = setInterval(()=>{ if (ws.readyState === WebSocket.OPEN) ws.send(packet(2)); },30000);
      }).catch(()=>{});
    }).catch(fallback);
  }
  document.addEventListener('visibilitychange',connect,{signal});
  connect();
}
