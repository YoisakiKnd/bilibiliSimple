"""Build the flat ZIP understood by the 0.7/0.8 unpacked updater."""
import hashlib
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
ext = root / 'extension'
limit = 4 * 1024 * 1024

# Mirror install.js: never silently omit a nested resource or an unsupported name.
files = sorted(p for p in ext.iterdir() if p.name != '.DS_Store')
for path in files:
    if not re.fullmatch(r'manifest\.json|[A-Za-z0-9_-]+\.(js|css|html|png|svg)', path.name):
        raise SystemExit(f'Unsupported release entry: {path.name}')
files.append(root / 'README.md')
names = {p.name for p in files}
if len({name.lower() for name in names}) != len(files):
    raise SystemExit('Duplicate release entry (case-insensitive)')
for path in files:
    if path.is_symlink() or not path.is_file() or not path.stat().st_size:
        raise SystemExit(f'Expected a nonempty regular file: {path.name}')
if len(files) > 128 or sum(p.stat().st_size for p in files) > limit:
    raise SystemExit('Updater limit: 128 entries, 4 MiB uncompressed')

manifest = json.loads((ext / 'manifest.json').read_text('utf-8'))
version = manifest['version']
if (not re.fullmatch(r'(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){2}', version)
        or version == '0.0.0' or max(map(int, version.split('.'))) > 65535
        or version != json.loads((root / 'package.json').read_text('utf-8'))['version']):
    raise SystemExit('Invalid or inconsistent release version')
required = {'manifest.json', 'worker.js', 'host.js', 'app.html', 'app.js', 'player.html',
            'player.js', 'upgrade.html', 'upgrade.js', 'install.js', 'updates.js', *manifest['icons'].values()}
if required - names:
    raise SystemExit('Missing release files: ' + ', '.join(sorted(required - names)))

# Write on the same volume and replace only after verifying the complete archive.
target = root / f'Bilibili-Simple-{version}.zip'
with TemporaryDirectory(dir=root) as temp:
    pending = Path(temp) / target.name
    with ZipFile(pending, 'w') as archive:
        for path in files:
            entry = ZipInfo(path.name)  # Fixed timestamp, independent of checkout time.
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED)
    with ZipFile(pending) as archive:
        if pending.stat().st_size > limit or archive.testzip() is not None:
            raise SystemExit('Invalid ZIP or compressed size exceeds 4 MiB')
        if any(f.flag_bits or f.compress_type != ZIP_DEFLATED for f in archive.infolist()):
            raise SystemExit('Unsupported ZIP entry flags or compression method')
    digest = hashlib.sha256(pending.read_bytes()).hexdigest()
    pending.replace(target)
print(f'{len(files)} files, {target.stat().st_size} bytes, sha256:{digest}')
print(target)
