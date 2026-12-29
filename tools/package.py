"""Build a flat ZIP with standard deflated entries for the unpacked updater."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
ext = root / 'extension'
version = json.loads((ext / 'manifest.json').read_text('utf-8'))['version']
target = root / ('Bilibili-Simple-' + version + '.zip')
files = [f for f in sorted(ext.iterdir()) if f.suffix in {'.html', '.js', '.css', '.json', '.png', '.svg'}]
files.append(root / 'README.md')
with ZipFile(target,'w',compression=ZIP_DEFLATED) as archive:
    for path in files:
        archive.write(path, path.name)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    assert all('/' not in f.filename and f.flag_bits == 0 for f in archive.infolist())
print(target)
