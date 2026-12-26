# Stock queries in the browser with Vortex

[Compare all 14 queries](https://alitrack.github.io/stocks-vortex-demo/compare.html) · [中文对比](https://alitrack.github.io/stocks-vortex-demo/compare.html?lang=zh) · [Vortex demo](https://alitrack.github.io/stocks-vortex-demo/) · [Parquet demo](https://alitrack.github.io/stocks-parquet-demo/)

Try Q01 first for a small IBM lookup. Run Q07 twice in each tab to see the effect of reusing imported tables. For reproducible timings use the scripted sequence below. The comparison page shows recorded local measurements and links to both live editions.

This experiment reuses the [Parquet demo](https://github.com/alitrack/stocks-parquet-demo/tree/4e221f9756acc42d3133c71d38d033d883b21ad9) and its 14 SQL examples. Keep Parquet for the public site. In three desktop Chromium sessions per edition, loading Vortex into DuckDB improved repeated scans but increased the total wait and downloaded more stock data.

## Reproduce

Use Python 3.12+, curl, uv and a desktop browser. Run from the repository root. The first step downloads the v2-data release and pinned runtime files. If upstream Explorer assets rotate, supply a directory containing the original files named in `scripts/assets.py` as its first argument. Checksums are mandatory. The local test used a mirror. The source data and generated site stay outside Git.

```sh
python3 scripts/assets.py
uv run --with duckdb==2.0.1 python -c 'import duckdb; duckdb.execute("INSTALL vortex")'
uv run --with duckdb==2.0.1 python scripts/build.py .cache/release
python3 -m http.server 8000 --bind 127.0.0.1 --directory web
```

Open http://127.0.0.1:8000/ and select an example. The builder checks Vortex 0.92.0 and compares rows in order, including duplicates and nulls. The browser opens one file at a time with a pinned Vortex Explorer worker and passes Arrow IPC to DuckDB-WASM 1.32.0. The first version exhausted DuckDB's 3.1 GiB memory budget during J1. The demo keeps only symbol and price for J1 and restores complete tables on demand. Switching back incurs a fresh decode even with a browser cache hit. Use a desktop with ample RAM.

## Paired test

Prepare the linked Parquet edition including its point files in `../stocks-parquet-demo/web`. Set BROWSER to the installed Chromium executable. The static server runs on loopback. Each invocation launches a new browser.

```sh
set -eu
for run in V1 P1 P2 V2 V3 P3; do
  case "$run" in V*) root=web ;; P*) root=../stocks-parquet-demo/web ;; esac
  case "$run" in *2) lang=zh ;; *) lang=en ;; esac
  uv run --with psutil==7.2.2 --with playwright==1.66.1 python tests/browser.py "$root" ".cache/$run" --lang "$lang" --browser "$BROWSER" > ".cache/$run.jsonl"
done
python3 tests/compare.py .cache
```

## Observations

WSL, Chromium 159.0.8154.58, identical query script and DuckDB WASM binary. Each session runs 22 clicks including repeats and two after reload. Each value below is a click-to-result time in milliseconds, in run order within each edition. Totals exclude page navigation and CSV export. No network throttling or host load isolation was used.

| Step | Parquet | Vortex via Arrow |
|---|---|---|
| First Q02 | 1240.4 / 1240.5 / 1242.4 | 4244.7 / 4259.1 / 4257.2 |
| First Q07 | 1457.5 / 1473.9 / 1475.5 | 5506.1 / 5524.8 / 5540.8 |
| Resident Q07 | 605.7 / 625.2 / 608.4 | 174.4 / 176.3 / 174.5 |
| First J1 | 11423.9 / 11492.1 / 11407.6 | 9737.2 / 9673.9 / 9672.8 |
| Q07 after J1 and A2 | 607.8 / 625.0 / 611.6 | 4006.5 / 4089.0 / 3974.2 |
| Sum | 31776.7 / 31294.0 / 31147.2 | 37960.1 / 38081.2 / 38023.6 |

Each session recorded 323,358,768 vs 441,272,836 encoded data bytes, excluding scripts and engines. Sampled sums of Chromium process RSS peaked at about 4.0 vs 7.2 decimal GB and can double-count shared memory. All 66 pairs matched as exported CSV records with multiplicity. Nine pairs differed only within ties on Q03, A1 and A3. This comparison covers displayed CSV values. It does not establish binary equality of internal SQL types. The two paths differ in materialization, so the repeated scan measures reuse of imported tables. These timings do not predict native Vortex, GPU or public-site performance.
