"""Offline Chromium integration test, synthetic Lore Atom / gzip mbox."""
import gzip, tempfile, pathlib, shutil
from xml.sax.saxutils import escape
from playwright.sync_api import sync_playwright, expect
EXT=pathlib.Path(__file__).resolve().parents[1]
BASE='https://lore.kernel.org'
C1='20261213000000.111-1-alice@example.org'; P1='20261213000000.111-2-alice@example.org'; P2='20261213000000.111-3-alice@example.org'; R='review@example.org'; C2='20261215000000.222-1-alice@example.org'; Q1='20261215000000.222-2-alice@example.org'; OTHER='report@example.org'
def msg(id,subject,body,parent=None,author='Alice <alice@example.org>',date='Tue, 15 Dec 2026 12:00:00 +0000'):
    return 'From mboxrd@z Thu Jan  1 00:00:00 1970\n'+f'From: {author}\nDate: {date}\nSubject: {subject}\nMessage-ID: <{id}>\n'+(f'In-Reply-To: <{parent}>\n' if parent else '')+'\n'+body+'\n\n'
V1=msg(C1,'[PATCH 0/2] mm: improve MGLRU reclaim','Initial proposal.\nchange-id: demo-series')+msg(P1,'[PATCH 1/2] mm: reclaim feedback','diff --git a/mm/vmscan.c b/mm/vmscan.c\n@@ -1,1 +1,1 @@\n-old\n+new',C1)+msg(P2,'[PATCH 2/2] mm: add selftests','Tests.',C1)+msg(R,'Re: [PATCH 1/2] mm: reclaim feedback','MGLRU review comment: please test pressure.',P1,'Reviewer <review@example.org>')
V2=msg(C2,'[PATCH v2 0/1] mm: improve MGLRU reclaim','Address review.\nchange-id: demo-series')+msg(Q1,'[PATCH v2 1/1] mm: reclaim feedback','diff --git a/mm/vmscan.c b/mm/vmscan.c\n@@ -1,1 +1,1 @@\n-old\n+new version',C2)
def atom(items):
    return '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">'+''.join(f'<entry><id>urn:uuid:{i}</id><title>{escape(s)}</title><link href="{BASE}/all/{i}/"/><author><name>Alice</name><email>alice@example.org</email></author><updated>2026-12-15T12:00:00Z</updated></entry>' for i,s in items)+'</feed>'
with sync_playwright() as p, tempfile.TemporaryDirectory() as temp:
    import json, base64
    tmp=pathlib.Path(temp)
    # Offline harness runs the real UI / parser / network client against fixture responses.
    # It substitutes the page URL and stylesheet resolver, not the grouping logic.
    BASE='https://lore.kernel.org'
    fixtures={"base":BASE,"initial":atom([(P1,'[PATCH 1/2] mm: reclaim feedback'),(R,'Re: [PATCH 1/2] mm: reclaim feedback'),(OTHER,'[kernel-cve-report] New CVE entries this week')]),"discovery":atom([(C1,'[PATCH 0/2] mm: improve MGLRU reclaim'),(C2,'[PATCH v2 0/1] mm: improve MGLRU reclaim')]),"empty":atom([]),"v1":base64.b64encode(gzip.compress(V1.encode())).decode(),"v2":base64.b64encode(gzip.compress(V2.encode())).decode(),"v2ids":[C2,Q1],"other":base64.b64encode(gzip.compress(msg(OTHER,"[kernel-cve-report] New CVE entries this week","MGLRU report body").encode())).decode(),"otherid":OTHER}
    (tmp/'fixture.js').write_text('const fixture='+json.dumps(fixtures)+';'+"""
    globalThis.requests=[];globalThis.fetch=async function(input){let u=new URL(input);requests.push(u.href);if(u.searchParams.get('x')==='A'){let q=u.searchParams.get('q')||'';return new Response(u.searchParams.has('o')?fixture.empty:q.includes('change-id')||q.includes('s:')?fixture.discovery:fixture.initial.replaceAll('</entry>','<content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">'+'a'.repeat(6*1024*1024)+'</div></content></entry>'))}if(u.pathname.endsWith('/t.mbox.gz')){let id=decodeURIComponent(u.pathname.split('/')[2]);return new Response(Uint8Array.from(atob(id===fixture.otherid?fixture.other:fixture.v2ids.includes(id)?fixture.v2:fixture.v1),c=>c.charCodeAt(0)))}throw Error('Unexpected fetch '+u.href)};
    """)
    for name in ('core.js','api.js','message-render.js','reader.css'):shutil.copy(EXT/name,tmp/name)
    reader=(EXT/'reader.js').read_text().replace('loc=new URL(location.href)', 'loc=new URL(globalThis.testurl)').replace('location.origin','loc.origin').replace("let css=document.createElement('link');css.rel='stylesheet';css.href=chrome.runtime.getURL('reader.css');","let css=document.createElement('style');css.textContent=globalThis.testcss;")
    (tmp/'reader.js').write_text(reader)
    (tmp/'index.html').write_text('<html><body><pre>Original lore fixture</pre><script src="fixture.js"></script><script src="core.js"></script><script src="api.js"></script><script src="message-render.js"></script><script src="reader.js"></script></body></html>')
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox']); page=browser.new_page(viewport={'width':1500,'height':1000});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    def load(testurl):
        page.goto('about:blank');page.set_content('<html><body><pre>Original lore fixture</pre></body></html>');page.evaluate('(x)=>{globalThis.testurl=x[0];globalThis.testcss=x[1]}',[testurl,(tmp/'reader.css').read_text()]);
        for name in ('fixture.js','core.js','api.js','message-render.js','reader.js'):page.add_script_tag(content=(tmp/name).read_text())
    load(BASE+'/all/?q=MGLRU'); expect(page.locator('#counts')).to_contain_text('0 groups · 3 search hits · 0 loaded messages',timeout=10000)
    expect(page.locator('#notice')).to_contain_text('Search loaded'); assert not [u for u in page.evaluate('requests') if 't.mbox.gz' in u]; page.locator('#results button[data-action=hit]').filter(has_text='[PATCH 1/2] mm: reclaim feedback').first.click(); expect(page.locator('#notice')).to_contain_text('Thread loaded'); expect(page.locator('#main')).to_contain_text('mm: reclaim feedback'); expect(page.locator('#main')).to_contain_text('please test pressure')
    assert len([u for u in page.evaluate('requests') if 't.mbox.gz' in u])==1
    page.get_by_role('button',name='Find revisions',exact=True).click(); expect(page.locator('#notice')).to_contain_text('Revision discovery finished',timeout=10000); expect(page.locator('#main')).to_contain_text('2 discovered revisions'); page.locator('.revision-list').get_by_role('button',name='v2 · latest found').click(); expect(page.locator('#main')).to_contain_text('1/1 patches');
    page.get_by_role('button',name='Compare revisions',exact=True).click();expect(page.locator('#main')).to_contain_text('Subject-matched message comparison');expect(page.locator('#main')).to_contain_text('modified');
    page.locator('#main .tabs').get_by_role('button',name='Patches',exact=True).click(); page.get_by_role('button',name='Expand all',exact=True).click(); page.screenshot(path=str(EXT.parent/'lore-series-extension-preview-v2.png'))
    page.get_by_role('button',name='Mail hits').click(); expect(page.locator('#results')).to_contain_text('Re: [PATCH 1/2]');page.locator('#results').get_by_role('button',name='Re: [PATCH 1/2] mm: reclaim feedback',exact=False).click();expect(page.locator('#main')).to_contain_text('2/2 patches');page.get_by_role('button',name='Series view').click();page.get_by_role('button',name='Expand all',exact=True).click();page.locator('#notice').evaluate("e=>e.textContent='OFFLINE TEST FIXTURE — synthetic Atom and mbox responses'");page.screenshot(path=str(EXT.parent/'lore-series-extension-preview.png'));
    assert not any('report%40example.org' in u for u in page.evaluate('requests'));page.locator('#results button[data-action=hit]').filter(has_text='New CVE entries').click();expect(page.locator('#notice')).to_contain_text('Thread loaded');expect(page.locator('#main')).to_contain_text('MGLRU report body');assert sum('report%40example.org' in u for u in page.evaluate('requests'))==1; before=len([u for u in page.evaluate('requests') if 't.mbox.gz' in u]);page.get_by_role('button',name='Next search page').click();expect(page.locator('#notice')).to_contain_text('Search page loaded');assert not page.get_by_role('button',name='Next search page').count();assert len([u for u in page.evaluate('requests') if 't.mbox.gz' in u])==before;
    page.get_by_role('button',name='Original lore ×').click();expect(page.locator('#lore-series-launcher')).to_be_visible();page.get_by_role('button',name='Open Series View').click();expect(page.locator('#main')).to_be_visible();assert not errors,errors
    from urllib.parse import quote
    load(BASE+'/all/'+P1+'/');page.get_by_role('button',name='Open Series View').click();expect(page.locator('#notice')).to_contain_text('Thread loaded',timeout=10000);expect(page.locator('#main')).to_contain_text('2/2 patches');assert not errors,errors
    browser.close();print('PASS: offline Chromium UI, Atom search, gzip mbox, hit deduplication, revision discovery, switching, comparison, original view, pagination, message entry point.')
