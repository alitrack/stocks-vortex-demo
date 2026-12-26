"""Run one isolated browser per invocation. CSVs and JSON go outside web/."""
import argparse
import functools
import hashlib
import json
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Thread

import psutil
from playwright.sync_api import sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


parser = argparse.ArgumentParser()
parser.add_argument('root')
parser.add_argument('out', type=Path)
parser.add_argument('--lang', choices=['en', 'zh'], default='en')
parser.add_argument('--browser')
args = parser.parse_args()
args.out.mkdir(exist_ok=True, parents=True)
server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=args.root))
Thread(target=server.serve_forever, daemon=True).start()
stop = Event()
samples = []


def sample():
    root = psutil.Process()
    while not stop.is_set():
        rss = 0
        for process in root.children(recursive=True):
            try:
                if 'chrom' in process.name():
                    rss += process.memory_info().rss
            except psutil.NoSuchProcess:
                continue
        samples.append((time.monotonic(), rss))
        stop.wait(.05)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.browser)
    page = browser.new_page()
    page.set_default_timeout(120000)
    page.on('dialog', lambda d: d.accept())
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    Thread(target=sample, daemon=True).start()
    page.goto(f'http://127.0.0.1:{server.server_port}/?lang={args.lang}')
    page.wait_for_selector('#q01')
    assert page.locator('html').get_attribute('lang').startswith(args.lang)
    for width in (390, 1280):
        page.set_viewport_size(dict(width=width, height=840))
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    order = ['q01','q05','q04','q06','q02','q03','a1','a2','q07','a3','a4','a5','q08','j1']
    assert set(page.locator('#cards section').evaluate_all('els=>els.map(el=>el.id)')) == set(order)
    for index, key in enumerate(order[:-1] + ['q07','j1','j1','q01','q05','a2','q07','reload','q01','q05']):
        if key == 'reload':
            page.reload()
            page.wait_for_selector('#q01')
            continue
        page.evaluate('performance.clearResourceTimings()')
        card = page.locator('#' + key)
        start = time.monotonic()
        card.locator('.run').click()
        page.wait_for_function("id=>!document.querySelector('#'+id+' .run').disabled", arg=key)
        ms = round((time.monotonic()-start)*1000, 1)
        summary = card.locator('.result').inner_text().splitlines()[0]
        assert 'Row count matches' in summary or '行数与基准一致' in summary, summary
        amounts = page.evaluate(r"""() => performance.getEntriesByType('resource')
          .filter(x=>/\.(vortex|parquet)(\?|$)/.test(x.name)).map(x=>x.encodedBodySize)""")
        if index >= len(order) - 1:
            assert not amounts, amounts
        with page.expect_download() as dl:
            card.locator('.result button').click()
        data = dl.value.path().read_bytes()
        path = args.out / f'{index:02}-{key}.csv'
        path.write_bytes(data)
        row = dict(id=key, index=index, wallMs=ms, bytes=sum(amounts), result=summary,
                   sha256=hashlib.sha256(data).hexdigest(), peakBrowserRSS=max(x[1] for x in samples))
        if page.locator('#timing-'+key).count():
            row['stages'] = page.locator('#timing-'+key).inner_text()
        print(json.dumps(row, ensure_ascii=False), flush=True)
        assert not errors, errors
    stop.set()
    browser.close()
server.shutdown()
