"""Offline Chromium test: advanced search panel (author, date, subject, file, patches only)."""
import json, os, pathlib
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright, expect

P = pathlib.Path(__file__).resolve().parents[1]
BASE = 'https://lore.kernel.org'
CHROMIUM = os.environ.get('CHROMIUM_PATH') or ('/usr/bin/chromium' if os.path.exists('/usr/bin/chromium') else None)
HIT = 'patch@example.org'
atom = (f'<feed xmlns="http://www.w3.org/2005/Atom"><entry><author><name>Alice</name><email>alice@example.org</email></author>'
        f'<title>[PATCH] mm: fixture</title><link href="{BASE}/all/{HIT}/"/><updated>2026-02-01T00:00:00Z</updated></entry></feed>')
mbox = ('From mboxrd@z Thu Jan  1 00:00:00 1970\nFrom: Alice <alice@example.org>\nDate: Sun, 1 Feb 2026 00:00:00 +0000\n'
        f'Subject: [PATCH] mm: fixture\nMessage-ID: <{HIT}>\n\nThis touches MGLRU aging.\n\n')
mock = 'const fixture=' + json.dumps({'atom': atom, 'mbox': mbox}) + ''';globalThis.requests=[];globalThis.fetch=async input=>{let u=new URL(input);requests.push(u.href);
if(u.searchParams.get('x')==='A')return new Response(u.searchParams.has('o')?'</feed>':fixture.atom);if(u.pathname.endsWith('/t.mbox.gz'))return new Response(fixture.mbox);throw Error('Unexpected request '+u.href)};'''
reader = (P / 'reader.js').read_text().replace('loc=new URL(location.href)', 'loc=new URL(globalThis.testurl)').replace('location.origin', 'loc.origin').replace(
    "let css=document.createElement('link');css.rel='stylesheet';css.href=chrome.runtime.getURL('reader.css');",
    "let css=document.createElement('style');css.textContent=globalThis.testcss;")

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': 1500, 'height': 900})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_content('<html><body>Offline filter test</body></html>')
    page.evaluate('(x)=>{globalThis.testurl=x[0];globalThis.testcss=x[1]}', [BASE + '/all/?q=MGLRU', (P / 'reader.css').read_text()])
    for src in [mock, *[(P / n).read_text() for n in ('core.js', 'api.js', 'message-render.js')], reader]:
        page.add_script_tag(content=src)
    notice, panel, toggle, query = (page.locator(s) for s in ('#notice', '#filterPanel', '#filterToggle', '#query'))
    field = lambda name: panel.locator(f'[data-filter={name}]')
    searches = lambda: [parse_qs(urlparse(u).query) for u in page.evaluate('requests') if 'x=A' in u]
    expect(notice).to_contain_text('Search loaded')
    assert searches()[-1]['q'] == ['MGLRU']

    # Fields combine with the search box; the box itself keeps only the free text.
    expect(panel).to_be_hidden()
    toggle.click()
    expect(field('author')).to_be_focused()
    field('author').fill('Alice')
    field('from').fill('2026-01-01')
    field('to').fill('2026-02-28')
    field('patches').check()
    expect(toggle).to_have_text('Filters (4)')
    expected = 'f:"Alice" AND d:20260101..20260228 AND s:PATCH AND ( MGLRU ) AND NOT s:"Re PATCH" AND NOT s:"Re RFC PATCH"'
    expect(page.locator('#filterPreview')).to_have_text(expected)
    page.get_by_role('button', name='Apply filters', exact=True).click()
    expect(notice).to_contain_text('Search loaded')
    expect(panel).to_be_hidden()
    expect(query).to_have_value('MGLRU')
    assert searches()[-1]['q'] == [expected], searches()[-1]

    # Pagination keeps the filters; free text is still highlighted in message bodies.
    page.get_by_role('button', name='Next search page').click()
    expect(notice).to_contain_text('Search page loaded')
    assert searches()[-1]['q'] == [expected] and searches()[-1]['o'] == ['1'], searches()[-1]
    page.locator('#results button[data-action=hit]').first.click()
    expect(notice).to_contain_text('Thread loaded')
    expect(page.locator('#main mark').first).to_have_text('MGLRU')

    # A reversed range cannot be submitted, and a closed panel reopens to show why.
    count = len(searches())
    toggle.click()
    field('to').fill('2025-12-31')
    page.keyboard.press('Escape')
    expect(panel).to_be_hidden()
    expect(toggle).to_be_focused()
    expect(page.locator('#lore-series-reader')).to_be_visible()
    query.press('Enter')
    expect(panel).to_be_visible()
    assert len(searches()) == count

    # Clearing restores a plain search; clicking outside closes the panel.
    page.get_by_role('button', name='Clear filters', exact=True).click()
    expect(toggle).to_have_text('Filters')
    page.locator('#main').click(position={'x': 5, 'y': 400})
    expect(panel).to_be_hidden()
    query.press('Enter')
    expect(notice).to_contain_text('Search loaded')
    assert len(searches()) == count  # identical query is served from the cache

    # Filters alone are a valid search; nothing at all is not.
    query.fill('')
    query.press('Enter')
    expect(notice).to_contain_text('Enter a lore search query or a filter')
    toggle.click()
    field('file').fill('mm/vmscan.c')
    field('file').press('Enter')
    expect(notice).to_contain_text('Search loaded')
    assert searches()[-1]['q'] == ['dfn:"mm/vmscan.c"'], searches()[-1]

    for width in (1500, 1000, 390):
        page.set_viewport_size({'width': width, 'height': 800})
        toggle.click()
        box = panel.bounding_box()
        assert box['x'] >= 0 and box['x'] + box['width'] <= width and box['y'] + box['height'] <= 800, (width, box)
        if os.environ.get('SHOT_DIR'):
            page.screenshot(path=f"{os.environ['SHOT_DIR']}/filters-{width}.png")
        toggle.click()
    assert not errors, errors
    browser.close()
    print('PASS: advanced search panel: composed query, pagination, highlighting, date validation, Escape/outside close, clear, filter-only search, responsive bounds.')
