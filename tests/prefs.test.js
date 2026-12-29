import test from 'node:test';
import assert from 'node:assert/strict';
import {buildBackup, maxBytes, parseBackup, reset, restore} from '../extension/data.js';
import {commit, defaults} from '../extension/preferences.js';

const video = {id:'BV1qW4y1a7fU',p:2,title:'课程',t:1.25,duration:100,at:123456789};
const room = {roomid:'1234',title:'房间'};
const group = {id:'abcdef012345',name:'课程',items:[video]};
const original = {
  format:'bilibili-simple', version:1,
  settings:{...defaults,modules:{queue:false},takeover:{home:false},blocked:['屏蔽词']},
  player:{privateMode:'on',speed:'1.25',audioQuality:'auto',mode:'shuffle',dmArea:'75',watchCodec:'av1',watchMode:'loop',watchAudio:'30280'},
  history:{recent:[video],historyList:[video],liveHistory:[room]},
  lists:{queue:[video],playlists:[group],liveRooms:[room]}
};

function stores(t) {
  const before = Object.getOwnPropertyDescriptors(globalThis);
  const local = new Map();
  const area = {};
  const routes = [];
  const chrome = {
    storage:{local:{
      async get(keys) {
        const out = Array.isArray(keys) ? {} : structuredClone(keys);
        for (const key of Array.isArray(keys) ? keys : Object.keys(keys)) if (Object.hasOwn(area,key)) out[key] = structuredClone(area[key]);
        return out;
      },
      async set(values) { Object.assign(area,structuredClone(values)); },
      async remove(keys) { for (const key of keys) delete area[key]; }
    }},
    runtime:{async sendMessage(message) { routes.push(message); return true; }}
  };
  const localStorage = {
    getItem:key => local.get(key) ?? null,
    setItem:(key,value) => local.set(key,value),
    removeItem:key => local.delete(key)
  };
  for (const [name,value] of Object.entries({localStorage,chrome})) {
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(() => {
      if (before[name]) Object.defineProperty(globalThis,name,before[name]);
      else delete globalThis[name];
    });
  }
  return {area,local,chrome,routes};
}

test('v0.8 data and named lists round-trip; export only allows display and progress fields',async t => {
  const {area,local,routes} = stores(t);
  await restore(original,{settings:true,history:true,lists:true});
  area.updateTab = {id:789};
  area.modules.secret = false;
  local.set('searchHistory','["secret"]');
  local.set('liveLine','secret');
  local.set('SESSDATA','secret');
  local.set('recent',JSON.stringify([{...video,pic:'https://user:secret@i0.hdslb.com/bfs/a.jpg@480w?secret#secret',url:'secret',token:'secret'}]));
  const source = await (await buildBackup()).text();
  assert.doesNotMatch(source,/secret|SESSDATA|updateTab|liveLine/);
  const data = parseBackup(source);
  assert.equal(data.history.recent[0].pic,'https://i0.hdslb.com/bfs/a.jpg');
  delete data.history.recent[0].pic;
  assert.deepEqual(data,original);
  assert.deepEqual(routes,['apply-routes']);
  await reset();
  assert.deepEqual(area,{...defaults,updateTab:{id:789}});
  assert.equal(local.has('privateMode'),false);
  assert.equal(local.get('searchHistory'),'["secret"]');
  assert.deepEqual(JSON.parse(local.get('playlists')),[group]);
});

test('strict schema rejects malformed, oversized and unrecognized content before writing',() => {
  assert.throws(() => parseBackup('not JSON'));
  assert.throws(() => parseBackup(' '.repeat(maxBytes + 1)));
  const legacy = JSON.parse(JSON.stringify(original));
  legacy.history.historyList = [{id:video.id,p:1,t:0,title:'旧记录'}];
  assert.deepEqual(parseBackup(JSON.stringify(legacy)),legacy);
  assert.throws(() => parseBackup(JSON.stringify(original).replace('"format"','"__proto__":{},"format"')));
  for (const change of [
    x => x.version = 2, x => x.updateTab = {}, x => delete x.settings.theme,
    x => x.settings.modules.home = false, x => x.settings.takeover.live = true,
    x => x.settings.hiddenNav = ['home'], x => x.settings.navOrder = ['live','live'],
    x => x.settings.blocked = ['bili_jct=abc'], x => x.settings.blocked = ['x'.repeat(201)],
    x => x.player.volume = '-1', x => x.player.speed = 'Infinity', x => x.player.liveLine = 'example.org',
    x => x.player.watchAudio = '1234567', x => x.player.watchMode = 'shuffle', x => x.player.watchCodec = 'other',
    x => delete x.history.historyList[0].t, x => delete x.history.historyList[0].p,
    x => x.history.historyList = Array(31).fill(video), x => x.history.recent[0].id = 'javascript:bad',
    x => x.history.liveHistory[0].roomid = '123/4', x => x.history.recent[0].p = -1,
    x => x.lists.playlists[0].name = '默认清单', x => x.lists.playlists.push(group),
    x => x.lists.queue.push({...video,p:4}), x => x.lists.playlists[0].items.push(video),
    x => x.lists.playlists[0].items[0].csrf = '', x => x.lists.queue = Array(301).fill(video),
    x => x.lists.queue[0].pic = 'https://i0.hdslb.com/a.jpg?token=secret',
    x => x.lists.liveRooms[0].cover = 'https://not-hdslb.com/a.jpg'
  ]) {
    const data = JSON.parse(JSON.stringify(original));
    change(data);
    assert.throws(() => parseBackup(JSON.stringify(data)),undefined,String(change));
  }
});

test('selective import, rollback on route failure and local quota errors',async t => {
  const {area,local,chrome} = stores(t);
  await restore(original,{lists:true});
  assert.deepEqual([...local.keys()].sort(),['liveRooms','playlists','queue']);
  area.theme = 'dark';
  local.set('recent','[{}]');
  local.set('liveHistory','[{}]');
  local.set('speed','0.5');
  const before = new Map(local);
  let count = 0;
  chrome.runtime.sendMessage = async () => ++count > 1;
  await assert.rejects(restore(original,{settings:true,history:true}));
  assert.deepEqual(area,{theme:'dark'});
  assert.equal(count,2);
  assert.deepEqual(local,before);
  const save = localStorage.setItem;
  localStorage.setItem = (key,value) => {
    if (key === 'liveHistory') throw new Error('quota');
    save(key,value);
  };
  await assert.rejects(restore(original,{history:true}),/quota/);
  assert.deepEqual(local,before);
});

test('concurrent switches preserve other toggles within the same group',async t => {
  const {area} = stores(t);
  await Promise.all(['live','hot','queue'].map(key => commit({modules:{[key]:false}},{},'modules')));
  assert.deepEqual(area.modules,{live:false,hot:false,queue:false});
});
