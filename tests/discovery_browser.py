"""Offline Chromium test: bounded, resumable revision discovery.

Fixture: v9 of a series with 39 other revisions reachable by its exact title, plus
a broad terminology query that returns 450 unrelated covers over three pages
(the last page is short, so it is the final page, not a truncation).
"""
import base64, json, os, pathlib, re
from xml.sax.saxutils import escape
from playwright.sync_api import sync_playwright, expect

P = pathlib.Path(__file__).resolve().parents[1]
BASE = 'https://lore.kernel.org'
CHROMIUM = os.environ.get('CHROMIUM_PATH') or ('/usr/bin/chromium' if os.path.exists('/usr/bin/chromium') else None)
TITLE = 'mm: shared folio reclaim tracking'
VERSIONS = range(1, 41)


def msg(mid, subject, body, parent=None, day=1):
    return ('From mboxrd@z Thu Jan  1 00:00:00 1970\n'
            f'From: Alice <alice@example.org>\nDate: {day:02d} Dec 2024 12:00:00 +0000\nSubject: {subject}\nMessage-ID: <{mid}>\n'
            + (f'In-Reply-To: <{parent}>\n' if parent else '') + '\n' + body + '\n\n')


def thread(v):
    day = (v % 28) + 1
    return base64.b64encode((msg(f'cover-v{v}@example.org', f'[PATCH v{v} 0/1] {TITLE}', 'Cover.', day=day)
                             + msg(f'patch-v{v}@example.org', f'[PATCH v{v} 1/1] mm: track shared folio reclaim state', 'diff --git a/a.c b/a.c', f'cover-v{v}@example.org', day))
                            .encode()).decode()


def feed(items):
    return '<feed xmlns="http://www.w3.org/2005/Atom">' + ''.join(
        f'<entry><author><name>Alice</name><email>alice@example.org</email></author><title>{escape(s)}</title>'
        f'<link href="{BASE}/all/{i}/"/><updated>2024-12-01T12:00:00Z</updated></entry>' for i, s in items) + '</feed>'


related = [(f'cover-v{v}@example.org', f'[PATCH v{v} 0/1] {TITLE}') for v in VERSIONS if v != 9]
unrelated = [(f'net-{i}@example.org', f'[PATCH 0/1] net: unrelated driver cleanup {i}') for i in range(450)]
fixture = {
    'seed': feed([('cover-v9@example.org', f'[PATCH v9 0/1] {TITLE}')]),
    'title': feed(related),
    'terms': [feed(unrelated[o:o + 200]) for o in (0, 200, 400)],
    'threads': {f'cover-v{v}@example.org': thread(v) for v in VERSIONS},
}
mock = 'const fixture=' + json.dumps(fixture) + r''';globalThis.requests=[];
const none=()=>new Response('<html><body><pre>\n[No results found]</pre></body></html>',{status:404,headers:{'content-type':'text/html'}});
globalThis.fetch=async input=>{let u=new URL(input);requests.push(u.href);if(u.searchParams.get('x')==='A'){let q=u.searchParams.get('q'),o=Number(u.searchParams.get('o')||0);
 if(q==='folio')return new Response(o?'</feed>':fixture.seed);
 if(q.startsWith('s:"mm: shared folio'))return o?new Response('</feed>'):new Response(fixture.title);
 if(q.includes(' AND s:PATCH AND ('))return o>=600?new Response('</feed>'):new Response(fixture.terms[o/200]);
 return none()}
 if(u.pathname.endsWith('/t.mbox.gz')){let id=decodeURIComponent(u.pathname.split('/')[2]);if(!fixture.threads[id])throw Error('Unexpected thread '+id);return new Response(Uint8Array.from(atob(fixture.threads[id]),c=>c.charCodeAt(0)))}
 throw Error('Unexpected request '+u.href)};'''
reader = (P / 'reader.js').read_text().replace('loc=new URL(location.href)', 'loc=new URL(globalThis.testurl)').replace('location.origin', 'loc.origin').replace(
    "let css=document.createElement('link');css.rel='stylesheet';css.href=chrome.runtime.getURL('reader.css');",
    "let css=document.createElement('style');css.textContent=globalThis.testcss;")

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': 1500, 'height': 900})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_content('<html><body>Offline discovery test</body></html>')
    page.evaluate('(x)=>{globalThis.testurl=x[0];globalThis.testcss=x[1]}', [BASE + '/all/?q=folio', (P / 'reader.css').read_text()])
    for src in [mock, *[(P / n).read_text() for n in ('core.js', 'api.js', 'message-render.js')], reader]:
        page.add_script_tag(content=src)
    expect(page.locator('#notice')).to_contain_text('Search loaded')
    page.locator('#results button[data-action=hit]').first.click()
    expect(page.locator('#notice')).to_contain_text('Thread loaded')

    notice = page.locator('#notice')
    page.get_by_role('button', name='Find revisions', exact=True).click()
    expect(notice).to_contain_text('paused at the per-run limit (32 thread(s) loaded, 7 candidate(s) waiting)', timeout=30000)
    assert 'error' not in (notice.get_attribute('class') or ''), notice.get_attribute('class')
    expect(page.locator('.timeline-list .timeitem')).to_have_count(33)
    requests = page.evaluate('requests')
    terms_pages = sorted(int(re.search(r'[?&]o=(\d+)', u).group(1)) if 'o=' in u else 0 for u in requests if 's%3APATCH+AND+%28' in u or 's:PATCH AND (' in u)
    assert terms_pages == [0, 200, 400], terms_pages  # short third page ends the query; no fourth request
    assert not any('net-' in u for u in requests if 't.mbox.gz' in u), 'unrelated terminology hits must not be downloaded'

    before = len(page.evaluate('requests'))
    page.get_by_role('button', name='Find revisions', exact=True).click()
    expect(notice).to_contain_text('Revision discovery finished: 7 new thread(s) loaded, 450 unrelated hit(s) skipped', timeout=30000)
    expect(page.locator('.timeline-list .timeitem')).to_have_count(40)
    second = page.evaluate('requests')[before:]
    assert not any(('s%3APATCH+AND+%28' in u or 's:PATCH AND (' in u) and 'o=' in u for u in second), 'exhausted query pages must not be refetched'
    assert sum('t.mbox.gz' in u for u in second) == 7, second
    assert not errors, errors
    browser.close()
    print('PASS: resumable discovery: 32-thread run limit as a notice, continuation loads the remaining 7, short last page is not truncation, 450 unrelated terminology hits skipped, exhausted queries not refetched.')
