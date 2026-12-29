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
// One socket serves the sidebar and optional on-picture layer. No timers or
// compositor work when both are closed. History never enters the overlay.
function overlay(player,video,signal) {
  const layer = el('div','dm-layer live-dm');
  layer.ariaHidden = 'true';
  layer.style.opacity = Math.max(20,Math.min(100,Number(localStorage.dmOpacity || 90))) / 100;
  player.querySelector('.viewport').append(layer);
  const density = Math.min(10,Math.max(1,Number(localStorage.dmDensity) || 6));
  const active = new Map();
  const clear = () => {
    for (const motion of active.values()) motion.cancel();
    active.clear();
    layer.replaceChildren();
  };
  video.addEventListener('pause',clear,{signal});
  signal.addEventListener('abort',()=>{ clear(); layer.remove(); },{once:true});
  function show(text) {
    if (document.hidden || video.paused || !video.readyState || active.size >= density) return;
    const height = layer.clientHeight;
    const width = layer.clientWidth;
    const size = Math.min(26,Math.max(15,Math.floor(width/42)));
    let lane = 0;
    while (active.has(lane)) lane++;
    if (!width || (lane+1)*(size+7) > height*0.6) return;
    const cue = el('span','',text.slice(0,100));
    cue.style.top = (5+lane*(size+7))+'px';
    cue.style.fontSize = size+'px';
    layer.append(cue);
    const motion = cue.animate([{transform:'translateX('+width+'px)'},{transform:'translateX(-100%)'}],8500);
    active.set(lane,motion);
    motion.onfinish = () => {
      if (active.get(lane) === motion) active.delete(lane);
      cue.remove();
    };
  }
  return {show,clear};
}
function composer(room,signal,api) {
  const box = el('div','live-compose');
  const actions = el('div','actions');
  const status = el('small');
  status.setAttribute('role','status');
  const input = el('input','field');
  input.maxLength = 30;
  input.placeholder = input.ariaLabel = '发直播弹幕（最多 30 字）';
  const cancel = button('取消',()=>{ input.value = ''; status.textContent = ''; input.oninput(); });
  const send = button('发送',async event=>{
    const text = input.value.trim();
    if (!event.isTrusted || !text || send.disabled || signal.aborted) return;
    input.disabled = send.disabled = cancel.disabled = true;
    status.textContent = '正在发送…';
    try {
      await api('speak',signal,room,{text});
      input.value = '';
      status.textContent = '已提交，显示以直播间为准';
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    } finally {
      input.disabled = cancel.disabled = false;
      input.oninput();
    }
  },'pill accent');
  input.oninput = () => { send.disabled = !input.value.trim(); cancel.hidden = !input.value; };
  input.oninput();
  actions.append(input,cancel,send);
  box.append(actions,status);
  return box;
}
export function chat(side,room,signal,api,player,video,allowSpeak,indicator) {
  const box = el('div','watch-pane live-chat');
  const head = el('div','actions live-chat-head');
  const status = el('small');
  const rows = el('div');
  const layer = overlay(player,video,signal);
  const blocked = (localStorage.dmWords || '').split(/[，,\n]/).map(s=>s.trim().toLowerCase()).filter(Boolean);
  function visible(row) {
    if (typeof row?.text !== 'string' || !row.text.trim()) return false;
    const text = row.text.toLowerCase();
    return !blocked.some(word=>text.includes(word));
  }
  let channel,reading,frame,sidebar=false,picture=false,connected=false;
  const queue = [];
  function render(lines,live) {
    const follow = box.scrollTop + box.clientHeight >= box.scrollHeight - 45;
    const fragment = document.createDocumentFragment();
    for (const {nickname,text} of lines) {
      if (picture && live) layer.show(text);
      if (!sidebar) continue;
      const line = el('p');
      line.append(el('strong','',String(nickname || '观众').slice(0,60)),text.slice(0,300));
      fragment.append(line);
    }
    if (!sidebar) return;
    rows.append(fragment);
    while (rows.childElementCount > 80) rows.firstChild.remove();
    if (follow) box.scrollTop = box.scrollHeight;
  }
  function enqueue(item) {
    if (!visible(item)) return;
    if (queue.length === 80) queue.shift();
    queue.push(item);
    frame ||= requestAnimationFrame(()=>{
      frame = null;
      render(queue.splice(0),true);
    });
  }
  const recent = button('刷新最近弹幕',async () => {
    if (!sidebar || document.hidden || signal.aborted) return;
    reading?.abort();
    reading = new AbortController();
    const scope = AbortSignal.any([signal,reading.signal]);
    recent.disabled = true;
    try {
      const data = await api('messages',scope,room);
      if (scope.aborted) return;
      rows.replaceChildren();
      render((data.room || []).slice(-40).filter(visible),false);
      if (connected) rows.append(el('small','','以上为最近弹幕 · 以下实时更新'));
      else status.textContent = rows.childElementCount ? '最近弹幕 · 非实时' : '暂无可显示的弹幕';
    } catch (e) { if (!scope.aborted) status.textContent = e.message; }
    finally { if (!scope.aborted) recent.disabled = false; }
  },'pill');
  const retry = button('重连',connect,'pill');
  head.append(status,recent,retry);
  box.append(rows);
  side.append(head,box);
  if (allowSpeak) side.append(composer(room,signal,api));
  function disconnect() {
    channel?.abort();
    reading?.abort();
    recent.disabled = false;
    connected = false;
    cancelAnimationFrame(frame);
    frame = null;
    queue.length = 0;
    layer.clear();
  }
  function connect() {
    disconnect();
    if ((!sidebar && !picture) || document.hidden || signal.aborted) return;
    if (!navigator.onLine) {
      status.textContent = '等待网络恢复';
      indicator.textContent = '离线';
      return;
    }
    channel = new AbortController();
    const scope = AbortSignal.any([signal,channel.signal]);
    status.textContent = '正在连接…';
    indicator.textContent = '连接中';
    retry.hidden = true;
    function fallback() {
      if (scope.aborted) return;
      channel.abort();
      connected = false;
      status.textContent = '实时弹幕暂不可用';
      indicator.textContent = '实时不可用';
      retry.hidden = false;
      if (sidebar && !rows.childElementCount && !recent.disabled) recent.click();
    }
    api('chat',scope,room).then(data=>{
      const host = data.host_list?.find(item=>/^[\w.-]+\.bilibili\.com$/i.test(item.host) && Number(item.wss_port) === 443);
      if (scope.aborted) return;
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
        if (!item.connected) return connected && enqueue(item);
        clearTimeout(timeout);
        connected = true;
        status.textContent = '实时弹幕';
        indicator.textContent = '';
        if (!beat) beat = setInterval(()=>{ if (ws.readyState === WebSocket.OPEN) ws.send(packet(2)); },30000);
      }).catch(()=>{});
    }).catch(fallback);
  }
  document.addEventListener('visibilitychange',connect,{signal});
  window.addEventListener('online',connect,{signal});
  window.addEventListener('offline',connect,{signal});
  signal.addEventListener('abort',disconnect,{once:true});
  return (open,on) => {
    const active = sidebar || picture;
    sidebar = open;
    picture = on;
    indicator.hidden = !picture;
    if (!picture) layer.clear();
    if (!open) { reading?.abort(); recent.disabled = false; }
    if (active !== (open || on)) connect();
    else if (open && !connected && channel?.signal.aborted && !rows.childElementCount) recent.click();
  };
}
