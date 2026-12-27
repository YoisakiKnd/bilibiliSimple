import assert from 'node:assert/strict';
import test from 'node:test';
import {parseInput, videoInfo, audioSources} from '../extension/bili.js';

const id = 'BV1qW4y1a7fU';
test('paste a BV, av or full video URL with chapter and timestamp', () => {
  assert.deepEqual(parseInput(id), {id, p: 1, t: 0});
  assert.equal(parseInput('av1234').id, 'av1234');
  assert.deepEqual(parseInput(' https://www.bilibili.com/video/' + id + '/?p=3&t=78&other=x '), {id, p: 3, t: 78});
  assert.throws(() => parseInput('https://example.com/video/' + id));
  assert.throws(() => parseInput('https://www.bilibili.com/bangumi/play/ep456'));
});

test('keep only the playable metadata for each part', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({code: 0, data: {
    bvid: id, title: 'series', owner: {name: 'author'}, pages: [{cid: 12, part: 'one', extra: 'omit'}]
  }}));
  assert.deepEqual(await videoInfo(id), {id, title: 'series', author: 'author', pages: [{cid: 12, part: 'one'}]});
});

test('prefer high-bitrate audio, deduplicate mirrors and never use video or unknown hosts', async t => {
  const host = 'https://cdn.bilivideo.com/';
  const dash = {
    video: [{baseUrl: host + 'video'}],
    audio: [
      {baseUrl: host + 'low', bandwidth: 64},
      {base_url: host + 'high', bandwidth: 192, backup_url: [host + 'high', host + 'backup']},
      {baseUrl: 'https://bilivideo.com.example.org/other', bandwidth: 320}
    ]
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({code: 0, data: {dash}}));
  assert.deepEqual(await audioSources(id, 12), ['high', 'backup', 'low'].map(name => host + name));
  dash.audio = [];
  await assert.rejects(audioSources(id, 12), /独立音轨/);
});
