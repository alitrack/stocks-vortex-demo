"""Compare three paired browser runs with matching exported CSVs."""
import csv
import hashlib
import json
from collections import Counter
from pathlib import Path
import sys

root = Path(sys.argv[1])
keys = 'q01 q05 q04 q06 q02 q03 a1 a2 q07 a3 a4 a5 q08 q07 j1 j1 q01 q05 a2 q07 reload q01 q05'.split()
expected = [(i, k) for i, k in enumerate(keys) if k != 'reload']
exact = 0
for n in range(1, 4):
    runs = []
    for arm in ('P', 'V'):
        label = arm + str(n)
        logs = [json.loads(line) for line in (root / f'{label}.jsonl').read_text().splitlines()]
        if [(x['index'], x['id']) for x in logs] != expected:
            raise ValueError(label)
        outputs = []
        for row in logs:
            path = root / label / "{index:02}-{id}.csv".format(**row)
            if hashlib.sha256(path.read_bytes()).hexdigest() != row['sha256']:
                raise ValueError(path)
            with path.open(newline='', encoding='utf-8-sig') as stream:
                header, *records = list(csv.reader(stream, strict=True))
            if not records or any(len(x) != len(header) for x in records):
                raise ValueError(path)
            outputs.append((header, list(map(tuple, records))))
        runs.append(outputs)
        print(label, round(sum(x['wallMs'] for x in logs), 1), sum(x['bytes'] for x in logs), logs[-1]['peakBrowserRSS'])
    for (_, key), (h, a), (g, b) in zip(expected, *runs, strict=True):
        if h != g or Counter(a) != Counter(b):
            raise ValueError((n, key, 'content'))
        if a == b:
            exact += 1
        else:
            col = {'q03': 'pct_change', 'a1': 'n', 'a3': 'n'}[key]
            if [x[h.index(col)] for x in a] != [x[h.index(col)] for x in b]:
                raise ValueError((n, key, 'order'))
print('paired', len(expected)*3, 'same order', exact)
