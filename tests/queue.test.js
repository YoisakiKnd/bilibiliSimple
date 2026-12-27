import assert from 'node:assert/strict';
import test from 'node:test';
import {ordered, neighbors} from '../extension/queue.js';
import {link, route} from '../extension/catalog.js';

const items = Array.from({length:19},(_,i) => ({id:'av'+(19-i),p:2}));

test('queue order is non-destructive and independent of the visible page', () => {
  assert.equal(ordered(items,'oldest')[0].id,'av1');
  assert.equal(items[0].id,'av19');
  const state = neighbors(items,'av4','newest');
  assert.equal(state.number,16);
  assert.deepEqual(state.next,{id:'av3',p:2});
  assert.equal(neighbors(items,'av4','oldest').next.id,'av5');
  assert.equal(neighbors(items,'av19','oldest').next,undefined);
  assert.equal(neighbors(items,'av19','newest').prev,undefined);
});

test('only explicit local queue routes can start a sequence', () => {
  assert.equal(neighbors(items,'av1',''),null);
  assert.equal(neighbors(items,'av20','oldest'),null);
  assert.equal(route(link('watch',{id:'av1',list:'newest'})).list,'newest');
  assert.equal(route('#watch?id=av1&list=other').list,'');
  assert.equal(route('#https://www.bilibili.com/video/av1/?list=newest').list,undefined);
});
