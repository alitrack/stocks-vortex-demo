"""Fetch pinned inputs or use a local mirror directory. No runtime CDN."""
from pathlib import Path
import hashlib
import subprocess
import sys
import tarfile

root = Path(__file__).resolve().parents[1]
cache = root / '.cache'
cache.mkdir(exist_ok=True)
web = root / 'web'
vendor = web / 'vendor'
vendor.mkdir(exist_ok=True)
mirror = Path(sys.argv[1]) if len(sys.argv) > 1 else cache


def fetch(name, url, digest):
    path = mirror / name
    if not path.exists():
        if mirror != cache:
            raise FileNotFoundError(path)
        temp = path.with_suffix('.download')
        subprocess.run(['curl', '-fsSL', '--retry', '3', url, '-o', str(temp)], check=True)
        if checksum(temp) != digest:
            raise ValueError(f'Bad download {name}')
        temp.replace(path)
    if checksum(path) != digest:
        raise ValueError(f'Bad cached asset {name}')
    return path


def checksum(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


repo = 'alitrack/stocks-parquet-demo'
rev = '4e221f9756acc42d3133c71d38d033d883b21ad9'
data = fetch('stock.tar', f'https://github.com/{repo}/releases/download/v2-data/data-v2.tar',
             'c4b14202654df59535b755def20e7ac126b6b4d8313a79b0a282e893043646f1')
with tarfile.open(data) as tar:
    tar.extractall(cache / 'release', filter='data')

for name, digest in {
    'duckdb-wasm.esm.js': '92ec6eef899568389162b8edf89c1f624bda65cf44f2c3ccd04e73e0cf8a528a',
    'apache-arrow.esm.js': '815fe529fcfd839de06b7884e8dbfb705f1d988e4e5b472460412452537f5ffd',
    'flatbuffers.esm.js': 'e2e255fa750cc1ba9c2dbae40290cc8cb00a39546c926f86a49164ad1dea308f',
    'tslib.esm.js': '4f4982b6423bc56309d1d97cc76b26a4dc0e36c6cec7fee540a2ff8e0f408115',
}.items():
    src = fetch(name, f'https://raw.githubusercontent.com/{repo}/{rev}/web/vendor/{name}', digest)
    (vendor / name).write_bytes(src.read_bytes())

pkg = fetch('duckdb.tgz', 'https://registry.npmjs.org/@duckdb/duckdb-wasm/-/duckdb-wasm-1.32.0.tgz',
            '13c29d80888b795cb493b281685d3d3e1738db2fad50d419e2884c6585789722')
with tarfile.open(pkg) as tar:
    for name in ['duckdb-eh.wasm', 'duckdb-browser-eh.worker.js']:
        stream = tar.extractfile('package/dist/' + name)
        if stream is None:
            raise ValueError(name)
        (vendor / name).write_bytes(stream.read())

base = 'https://explore.vortex.dev/explorer/assets/'
worker = fetch('worker.js', base + 'vortex.worker-BFJqQrD9.js',
               'bec15e724d8a4ebaeaf7e704a2c464bbe77c21904ecfd7b5080d7c9d7101b7cf')
wasm = 'vortex_web_wasm_bg-DIbZ_AzV.wasm'
binary = fetch('full.wasm', base + wasm,
               'dce2d73cffcad3886bf188f5599ef32591dabda775793f2245b43b5714cded9e')
assets = web / 'explorer' / 'assets'
assets.mkdir(parents=True, exist_ok=True)
(assets / wasm).write_bytes(binary.read_bytes())
# Make the upstream absolute path work below a static site subdirectory.
(web / 'worker.js').write_bytes(worker.read_bytes().replace(b'`/explorer/assets/', b'`./explorer/assets/'))
