// npm run test:release builds the real ZIP first. No Git checkout or network required.
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {unpack} from '../extension/install.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const ext = join(root, 'extension');
const {version} = JSON.parse(readFileSync(join(root, 'package.json')));
const filename = 'Bilibili-Simple-' + version + '.zip';
const archive = readFileSync(join(root, filename));

// Released manifests (0.7.0, 0.8.0, 1.0.0) share these installer inputs.
// Do not derive them from the new package: that would mask permission changes.
const legacy = {
  name: 'Bilibili Simple · 轻站', minimum_chrome_version: '123', manifest_version: 3,
  permissions: ['activeTab', 'scripting', 'storage', 'declarativeNetRequestWithHostAccess'],
  optional_host_permissions: ['https://api.github.com/*', 'https://release-assets.githubusercontent.com/*'],
  host_permissions: ['https://www.bilibili.com/*', 'https://search.bilibili.com/*', 'https://*.hdslb.com/*',
    'https://api.bilibili.com/*', 'https://*.bilivideo.com/*', 'https://*.bilivideo.cn/*', 'https://*.bilivideo.net/*'],
  web_accessible_resources: [{resources: ['app.html', 'player.html'],
    matches: ['https://www.bilibili.com/*', 'https://search.bilibili.com/*']}],
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'none'; frame-ancestors https://www.bilibili.com https://search.bilibili.com"
  }
};

for (const from of ['0.7.0', '0.8.0', '1.0.0']) {
  test('release ZIP unpacks from ' + from + ' without changing permissions or losing files', async () => {
    const files = await unpack(Uint8Array.from(archive).buffer, {...legacy, version: from}, version);
    const manifest = JSON.parse(Buffer.from(files.get('manifest.json')));
    for (const key of [...Object.keys(legacy), 'optional_permissions']) assert.deepEqual(manifest[key], legacy[key], key);
    const paths = readdirSync(ext).filter(name => name !== '.DS_Store').map(name => [name, join(ext, name)]);
    paths.push(['README.md', join(root, 'README.md')]);
    assert.equal(files.size, paths.length);
    for (const [name, path] of paths) assert(readFileSync(path).equals(Buffer.from(files.get(name))), name);
  });
}

test('packaging ignores checkout times and rejects incompatible inputs without replacing the ZIP', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'light-release-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  for (const path of ['extension', 'package.json', 'README.md', 'tools/package.py']) {
    cpSync(join(root, path), join(cwd, path), {recursive: true});
  }
  const args = ['-O', 'tools/package.py'];
  execFileSync('python3', args, {cwd});
  const target = join(cwd, filename);
  const built = readFileSync(target);
  utimesSync(join(cwd, 'README.md'), 1, 1);
  execFileSync('python3', args, {cwd});
  assert(built.equals(readFileSync(target)));
  function reject(error) {
    const result = spawnSync('python3', args, {cwd, encoding: 'utf8'});
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
    assert(built.equals(readFileSync(target)));
  }
  const dir = join(cwd, 'extension');
  writeFileSync(join(dir, 'config.json'), '{}');
  reject(/Unsupported release entry/);
  rmSync(join(dir, 'config.json'));
  writeFileSync(join(dir, 'large.png'), Buffer.alloc(4 * 1024 * 1024));
  reject(/4 MiB/);
  rmSync(join(dir, 'large.png'));
  const extras = Array.from({length: 128}, (_, i) => join(dir, 'test-extra-' + i + '.js'));
  for (const file of extras) writeFileSync(file, '//');
  reject(/128 entries/);
  for (const file of extras) rmSync(file);
  rmSync(join(dir, 'worker.js'));
  reject(/Missing release files: worker.js/);
  cpSync(join(ext, 'worker.js'), join(dir, 'worker.js'));
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({version: '0.8.0'}));
  reject(/inconsistent release version/);
});
