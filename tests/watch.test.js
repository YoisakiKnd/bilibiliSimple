import test from 'node:test';
import assert from 'node:assert/strict';
import {cueFrom,lowerBound} from '../extension/danmaku.js';
import {timestamps} from '../extension/timestamps.js';

test('only simple, timed danmaku is accepted as text', () => {
  assert.deepEqual(cueFrom('0.125,1,25,255,other',' hi '),{time:0.125,mode:1,color:'#0000ff',text:'hi'});
  for (const mode of [4,5]) assert.equal(cueFrom('1,'+mode+',25,42','<b>hello</b>').text,'<b>hello</b>');
  for (const data of ['-1,1','NaN,1','0,7','0,8','0,9','']) assert.equal(cueFrom(data,'x'),null);
  assert.equal(cueFrom('2,5,25,0','  '),null);
  assert.equal(cueFrom('3,1','a'.repeat(500)).text.length,120);
});
test('seeking into a sorted list finds the first cue, even for identical times', () => {
  const list = [0,1,1,4,7].map(time => ({time}));
  assert.deepEqual([-1,0,1,1.1,4,8].map(t=>lowerBound(list,t)),[0,0,1,3,3,5]);
  assert.equal(lowerBound([],0),0);
});
test('plain timestamps resolve minutes and hours, not invalid times', () => {
  const text = '00:00 开始，1:23 进度，1:02:03 结尾 4:72 1234:56 00:70:00';
  const matches = timestamps(text);
  assert.deepEqual(matches.map(t=>t.seconds),[0,83,3723]);
  for (const t of matches) assert.equal(text.slice(t.index,t.index+t.label.length),t.label);
});
