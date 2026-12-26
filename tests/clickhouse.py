from playwright.sync_api import sync_playwright
import json, shutil

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
    for trial in range(3):
        page = browser.new_page()
        page.goto('https://trillionrows.com/dataset/stocks', timeout=60000)
        page.wait_for_selector('#query-8 .head .run')
        assert page.locator('#queries .card').count() == 8
        times = []
        for i in range(1, 9):
            card = '#query-' + str(i)
            page.locator(card + ' .head .run').click()
            page.wait_for_function("""id => [...document.querySelectorAll(id+' *')]
                .some(e => e._downloadButton && !e._downloadButton.hidden)""", arg=card)
            ns = page.locator(card + ' query-result').evaluate('e => Number(e.elapsedNs)')
            assert ns > 0, card
            times.append(ns)
        print(json.dumps(times), flush=True)
        page.close()
    browser.close()
