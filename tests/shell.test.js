import test from 'node:test';
import assert from 'node:assert/strict';
import {searchTarget} from '../extension/searchbox-input.js';
import {visibleNavigation} from '../extension/features.js';

test('navigation is independently ordered, hidden and enabled in each group', () => {
  const groups = visibleNavigation({navOrder:['fav','hot','hot','unknown','home'], hiddenNav:['home','following'],modules:{queue:false}});
  assert.deepEqual(groups,[['发现',['hot','home','live']],['我的',['fav','recent','later']]]);
  assert.equal(visibleNavigation({hiddenNav:['recent','queue','later','fav']}).length,1);
  assert.equal(visibleNavigation({})[0][1][0],'home');
});

test('search recognizes video, user and live destinations without interpreting numeric keywords as IDs', () => {
  const href = (...args) => searchTarget(...args).href;
  assert.equal(href(' https://www.bilibili.com/video/BV0000000001/?p=2&t=40&tracking=1 '),'#watch?id=BV0000000001&p=2&t=40');
  assert.equal(href('av123'),'#watch?id=av123&p=1');
  assert.equal(href('av123#listen'),'https://www.bilibili.com/video/av123/#listen');
  assert.equal(href('av123?p=2&t=12#listen'),'https://www.bilibili.com/video/av123/?p=2&t=12#listen');
  assert.equal(href('av123?t=0'),'#watch?id=av123&p=1&t=0');
  assert.equal(href('av123',{takeover:{watch:false}}),'https://www.bilibili.com/video/av123/?p=1&bs_original=1');
  assert.equal(href('https://space.bilibili.com/123/video?spm_id_from=2'),'#space?mid=123');
  assert.equal(href('https://m.bilibili.com/space/456'),'#space?mid=456');
  assert.equal(href('UID：789'),'#space?mid=789');
  assert.equal(href('live.bilibili.com/blanc/234?spm=1'),'#live?room=234');
  assert.equal(href('直播间 234',{modules:{live:false}}),'https://live.bilibili.com/234');
  assert.equal(href('234'),'#search?keyword=234');
  assert.equal(href('one two',{},'user'),'#search?keyword=one+two&type=bili_user');
  assert.equal(href('one two',{},'live'),'#live?keyword=one+two');
  assert.equal(href('https://search.bilibili.com/upuser?keyword=x&spm_id_from=1'),'#search?keyword=x&type=bili_user');
  assert.equal(href('https://search.bilibili.com/all?tids_1=17&keyword=x'),'#search?keyword=x&tid=17');
  assert.equal(href('https://search.bilibili.com/video?keyword=x&duration=2&order=click&page=2&tid=17'),'#search?keyword=x&duration=2&tid=17&order=click&page=2');
});

test('short links are canonicalized and unrelated destinations are never navigated', () => {
  assert.deepEqual(searchTarget('【分享】 https://b23.tv/A45jJ?spm_id_from=123'),{href:'https://b23.tv/A45jJ'});
  for (const input of ['https://b23.tv.evil.com/test','https://b23.tv/a/b','https://evil/b23.tv/a','https://b23.tv@evil.com/a',
    'https://x@space.bilibili.com/1', 'https://space.bilibili.com:8080/1','https://b23.tv/../../foo','javascript:alert(1)',
    'data:text/html,foo','//b23.tv/a','https://search.bilibili.com/all','https://live.bilibili.com/0','https://evil.com/video/av1']) {
    assert.equal(searchTarget(input),null,input);
  }
});
