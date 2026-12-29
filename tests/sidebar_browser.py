"""Offline Chromium test: sidebar toggles, keyboard shortcuts, lazy message rendering."""
import gzip, base64, json, os, pathlib
from xml.sax.saxutils import escape
from playwright.sync_api import sync_playwright, expect

P = pathlib.Path(__file__).resolve().parents[1]
BASE = 'https://lore.kernel.org'
CHROMIUM = os.environ.get('CHROMIUM_PATH') or ('/usr/bin/chromium' if os.path.exists('/usr/bin/chromium') else None)
COVER = '20261220000000.1-1-alice@example.org'


def msg(mid, subject, body, parent=None, author='Alice <alice@example.org>'):
    return ('From mboxrd@z Thu Jan  1 00:00:00 1970\n' f'From: {author}\nDate: Sun, 20 Dec 2026 12:00:00 +0000\n'
            f'Subject: {subject}\nMessage-ID: <{mid}>\n' + (f'In-Reply-To: <{parent}>\n' if parent else '') + '\n' + body + '\n\n')


patches = [f'20261220000000.1-{i + 2}-alice@example.org' for i in range(3)]
thread = msg(COVER, '[PATCH 0/3] mm: sidebar fixture', 'Cover body.')
for i, pid in enumerate(patches):
    thread += msg(pid, f'[PATCH {i + 1}/3] mm: patch {i + 1}', f'diff --git a/mm/a.c b/mm/a.c\n@@ -1 +1 @@\n-int a{i};\n+int lazy_body_{i};', COVER)
    thread += msg(f'review{i}@example.org', f'Re: [PATCH {i + 1}/3] mm: patch {i + 1}', f'reply body {i}', pid, 'Bob <bob@example.org>')
atom = ('<feed xmlns="http://www.w3.org/2005/Atom">' + ''.join(
    f'<entry><title>{escape(s)}</title><link href="{BASE}/all/{i}/"/><content type="xhtml"><div>{"x" * 1024}</div></content></entry>'
    for i, s in [(COVER, '[PATCH 0/3] mm: sidebar fixture')]) + '</feed>')
fixture = {'atom': atom, 'thread': base64.b64encode(gzip.compress(thread.encode())).decode()}
mock = 'const fixture=' + json.dumps(fixture) + ''';globalThis.fetch=async input=>{let u=new URL(input);if(u.searchParams.get('x')==='A')return new Response(u.searchParams.has('o')?'<feed/>':fixture.atom);if(u.pathname.endsWith('/t.mbox.gz'))return new Response(Uint8Array.from(atob(fixture.thread),c=>c.charCodeAt(0)));throw Error('Unexpected request '+u.href)};'''
reader = (P / 'reader.js').read_text().replace('loc=new URL(location.href)', 'loc=new URL(globalThis.testurl)').replace('location.origin', 'loc.origin').replace(
    "let css=document.createElement('link');css.rel='stylesheet';css.href=chrome.runtime.getURL('reader.css');",
    "let css=document.createElement('style');css.textContent=globalThis.testcss;")

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
    context = browser.new_context(viewport={'width': 1500, 'height': 900})
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    context.route('**/*', lambda route: route.fulfill(body='<html><body>Offline sidebar test</body></html>', content_type='text/html') if route.request.url.startswith(BASE) else route.abort())

    def load():
        # A routed lore origin gives the reader real localStorage; no network is used.
        page.goto(BASE + '/all/?q=sidebar')
        page.evaluate('(x)=>{globalThis.testurl=x[0];globalThis.testcss=x[1]}', [BASE + '/all/?q=sidebar', (P / 'reader.css').read_text()])
        for src in [mock, *[(P / n).read_text() for n in ('core.js', 'api.js', 'message-render.js')], reader]:
            page.add_script_tag(content=src)
        expect(page.locator('#notice')).to_contain_text('Search loaded')

    load()
    page.locator('#results button[data-action=hit]').first.click()
    expect(page.locator('#notice')).to_contain_text('Thread loaded')
    shell, results, timeline, main = (page.locator(s) for s in ('#shell', '#resultsPane', '#timeline', '#main'))

    # Lazy rendering: closed patches have no body until opened; opened state survives re-render.
    expect(page.locator('details.patch')).to_have_count(4)
    lazy = page.locator('details.patch:not([open]) > .patchbody[data-lazy]')
    assert lazy.count() >= 3, lazy.count()
    assert page.locator('#main').evaluate('e=>!e.textContent.includes("lazy_body_1")')
    second = page.locator('details.patch', has_text='mm: patch 2')
    second.locator('summary').click()
    expect(second.locator('.patch-code')).to_contain_text('lazy_body_1')
    expect(second.locator(':scope > .patchbody')).not_to_have_attribute('data-lazy', '1')
    reply = second.locator('details[data-reply]').first
    reply.locator('summary').click()
    expect(reply.locator('.discussion-body')).to_contain_text('reply body 1')
    page.locator('#main .tabs').get_by_role('button', name='Patches', exact=True).click()  # full re-render
    expect(page.locator('details.patch', has_text='mm: patch 2')).to_have_attribute('open', '')
    expect(page.locator('details[data-reply="review1@example.org"]')).to_have_attribute('open', '')
    page.get_by_role('button', name='Expand all', exact=True).click()
    expect(page.locator('.patchbody[data-lazy], .reply-body[data-lazy]')).to_have_count(0)
    expect(page.locator('#main')).to_contain_text('lazy_body_2')
    page.get_by_role('button', name='Collapse all', exact=True).click()
    expect(page.locator('details.patch[open]')).to_have_count(0)

    page.set_viewport_size({'width': 1152, 'height': 900})
    for selector, heading in (('.results > #toggleLeft', '.sidehead .eyebrow'),
                              ('.timeline > #toggleRight', '.timeline h3 span:first-child')):
        toggle = page.locator(selector)
        expect(toggle).to_be_visible()
        button = toggle.bounding_box()
        title = page.locator(heading).bounding_box()
        assert abs(button['y'] + button['height']/2 - title['y'] - title['height']/2) < 2
        arrow = "e=>getComputedStyle(e,'::before').transform"
        expanded = toggle.evaluate(arrow)
        toggle.click()
        assert toggle.evaluate(arrow) != expanded
        expect(toggle).to_be_visible()
        expect(toggle).to_have_attribute('aria-expanded', 'false')
        toggle.click()
        expect(toggle).to_have_attribute('aria-expanded', 'true')

    page.set_viewport_size({'width': 1500, 'height': 900})
    # Buttons and keyboard shortcuts.
    wide = main.evaluate('e=>e.getBoundingClientRect().width')
    expect(results).to_be_visible(); expect(timeline).to_be_visible()
    page.evaluate('()=>document.activeElement?.blur()')
    page.keyboard.press('[')
    expect(shell).to_have_class(__import__('re').compile(r'\bno-left\b')); expect(results).to_be_hidden()
    expect(page.locator('#toggleLeft')).to_have_attribute('aria-expanded', 'false')
    page.keyboard.press(']')
    expect(timeline).to_be_hidden()
    assert main.evaluate('e=>e.getBoundingClientRect().width') > wide + 400
    page.keyboard.press('Backslash')
    expect(results).to_be_visible(); expect(timeline).to_be_visible()
    page.locator('#query').click(); page.keyboard.type('[x]')
    expect(results).to_be_visible(); expect(page.locator('#query')).to_have_value('sidebar[x]')
    page.locator('#toggleRight').click()
    expect(timeline).to_be_hidden(); expect(page.locator('#toggleRight')).to_have_attribute('aria-expanded', 'false')
    # Focus inside a hidden pane moves to its toggle, so Escape still reaches the reader.
    page.locator('#seriesMode').focus(); page.keyboard.press('[')
    assert page.evaluate("()=>document.querySelector('#lore-series-reader').shadowRoot.activeElement?.id") == 'toggleLeft'

    # Preference persists across a reload of the reader.
    load()
    expect(page.locator('#shell')).to_have_class(__import__('re').compile(r'no-left.*no-right|no-right.*no-left'))
    page.locator('#toggleLeft').click(); page.locator('#toggleRight').click()

    # Narrow layout: without the left pane the timeline must not create an implicit column.
    page.set_viewport_size({'width': 1100, 'height': 900})
    page.locator('#results button[data-action=hit]').first.click()
    expect(page.locator('#notice')).to_contain_text('Thread loaded')
    page.keyboard.press('[')
    cols = page.locator('#shell').evaluate('e=>getComputedStyle(e).gridTemplateColumns.split(" ").length')
    assert cols == 1, cols
    assert abs(page.locator('aside.timeline').evaluate('e=>e.getBoundingClientRect().left') - page.locator('#main').evaluate('e=>e.getBoundingClientRect().left')) < 2

    page.keyboard.press('Escape')
    expect(page.locator('#lore-series-launcher')).to_be_visible()
    page.keyboard.press('[')  # ignored while the reader is closed
    assert not errors, errors
    browser.close()
    print('PASS: sidebar buttons, [ ] \\ shortcuts, input/IME guard, focus handoff, persistence, narrow grid, lazy patch/reply bodies, open-state retention, expand/collapse, Escape.')
