"""Convert the pinned release. Validate every full and projected shard."""
import hashlib
import json
from pathlib import Path
import sys
import duckdb

web = Path(__file__).resolve().parents[1] / 'web'
source = Path(sys.argv[1]).resolve()
manifest = json.loads((source / 'stats.json').read_text())
db = duckdb.connect(config={'threads': 1})
db.execute('LOAD vortex')
if db.execute('select vortex_version()').fetchall() != [('0.92.0',)]:
    raise RuntimeError('Expected Vortex 0.92.0')


def write(query, path):
    dest = web / path
    dest.parent.mkdir(exist_ok=True)
    db.execute(f'COPY ({query}) TO ? (FORMAT vortex)', [str(dest)])
    data = dest.read_bytes()
    return dict(path=path, bytes=len(data), sha256=hashlib.sha256(data).hexdigest())


def verify(query, paths):
    # Check both data and physical order, including NULLs and repeated rows.
    sql = f"""SELECT count(*) FROM
      (select *, row_number() over () as pos from ({query})) a
      positional join (select *, row_number() over () as pos from read_vortex(?)) b
      where a is distinct from b"""
    if db.execute(sql, [[str(web / p) for p in paths]]).fetchall() != [(0,)]:
        raise RuntimeError(paths[0])


for name, meta in manifest['files'].items():
    src = source / 'data' / (name + '.parquet')
    db.execute('create or replace temp table src as from read_parquet(?)', [str(src)])
    meta['raw'] = src.stat().st_size
    meta.update(write('from src', f'data/{name}.vortex'))
    verify('from src', [meta['path']])
    if not name.startswith(('daily_', 'intraday_')):
        continue
    cols = ('symbol,date,price,high' if name.startswith('daily_')
            else 'symbol,time,price,volume,ask,bid')
    start = 0
    parts = []
    for i, group in enumerate(meta['row_groups']):
        end = start + group['rows']
        query = f'select {cols} from src where rowid >= {start} and rowid < {end}'
        group['point'] = write(query, f'points/{name}_{i}.vortex')
        parts.append(group['point']['path'])
        start = end
    verify(f'select {cols} from src', parts)
    print(name, len(parts), flush=True)

files = manifest['files']
if len(files) != 41 or sum(x['rows'] for x in files.values()) != 43360773:
    raise RuntimeError('Wrong source manifest')
(web / 'stats.json').write_text(json.dumps(dict(format='vortex', files=files), separators=(',', ':')))
