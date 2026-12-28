"""Regression for long revision histories, C diff tokens, nested quoted replies.
Offline synthetic Atom and gzip mbox fixture; no live lore connection."""
import base64,gzip,json
from pathlib import Path
from xml.sax.saxutils import escape
from playwright.sync_api import sync_playwright,expect
P=Path(__file__).resolve().parents[1]; BASE='https://lore.kernel.org'
def msg(mid,subject,body,parent=None):
    return 'From mboxrd@z Thu Jan  1 00:00:00 1970\n'+f'From: Test Author <test@example.org>\nDate: Tue, 15 Dec 2026 12:00:00 +0000\nSubject: {subject}\nMessage-ID: <{mid}>\n'+(f'In-Reply-To: <{parent}>\n' if parent else '')+'\n'+body+'\n\n'
threads={}; covers=[]
for v in range(1,10):
    c=f'cover-v{v}@example.org'; p=f'patch-v{v}@example.org'; r=f'review-v{v}@example.org'; sub=f'[PATCH v{v} 0/1] mm: MGLRU fixture'; covers.append((c,sub));
    text=msg(c,sub,'Changes in v'+str(v)+':\n'+('\n'.join('- '+('Long changelog content '*20) for _ in range(6)))+'\nchange-id: timeline-fixture')
    text+=msg(p,f'[PATCH v{v} 1/1] mm: update folio','Test patch.\nSigned-off-by: Test Author <test@example.org>\ndiff --git a/mm/vmscan.c b/mm/vmscan.c\nindex 111..222 100644\n--- a/mm/vmscan.c\n+++ b/mm/vmscan.c\n@@ -1,2 +1,3 @@\n-int refs = 0;\n+unsigned int refs = folio_ref_count(folio);\n+if (refs > 42) return true;\n /* keep context */',c)
    text+=msg(r,f'Re: [PATCH v{v} 1/1] mm: update folio','On Monday, reviewer wrote:\n> First quoted line\n>> Nested quote\n> Third line\n> Fourth line\n> Fifth line\n> Sixth line\n> Seventh line\n> Eighth line\n\n**Review note**: please check `folio_ref_count()`\n- First item\n- Second item\n```c\nif (refs > 42) return true;\n```\n<img src=x onerror=alert(1)>',p)
    encoded=base64.b64encode(gzip.compress(text.encode())).decode()
    for mid in (c,p,r):threads[mid]=encoded

def atom(items):
    return '<feed xmlns="http://www.w3.org/2005/Atom">'+''.join(f'<entry><title>{escape(s)}</title><link href="{BASE}/all/{i}/"/><author><name>Test Author</name><email>test@example.org</email></author><updated>2026-12-15T12:00:00Z</updated></entry>' for i,s in items)+'</feed>'
fixture={'seed':atom(covers[-1:]),'all':atom(covers[::-1]),'empty':'</feed>','threads':threads}
mock='const fixture='+json.dumps(fixture)+''';globalThis.fetch=async input=>{let u=new URL(input);if(u.searchParams.get('x')==='A'){let q=u.searchParams.get('q')||'';return new Response(u.searchParams.has('o')?fixture.empty:q==='MGLRU'?fixture.seed:fixture.all)}if(u.pathname.endsWith('/t.mbox.gz')){let id=decodeURIComponent(u.pathname.split('/')[2]);return new Response(Uint8Array.from(atob(fixture.threads[id]),c=>c.charCodeAt(0)))}throw Error('Unexpected request '+u.href)};'''
reader=(P/'reader.js').read_text().replace('loc=new URL(location.href)','loc=new URL(globalThis.testurl)').replace('location.origin','loc.origin').replace("let css=document.createElement('link');css.rel='stylesheet';css.href=chrome.runtime.getURL('reader.css');","let css=document.createElement('style');css.textContent=globalThis.testcss;")
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=(__import__('os').environ.get('CHROMIUM_PATH') or ('/usr/bin/chromium' if __import__('os').path.exists('/usr/bin/chromium') else None)),headless=True,args=['--no-sandbox']);page=browser.new_page(viewport={'width':1440,'height':820});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content('<html><body>Offline presentation test</body></html>');page.evaluate('(x)=>{globalThis.testurl=x[0];globalThis.testcss=x[1]}',[BASE+'/all/?q=MGLRU',(P/'reader.css').read_text()]);
    for src in [mock,*[(P/n).read_text() for n in ('core.js','api.js','message-render.js')],reader]:page.add_script_tag(content=src)
    expect(page.locator('#notice')).to_contain_text('Search loaded');expect(page.locator('#counts')).to_contain_text('0 loaded messages');page.locator('#results button[data-action=hit]').first.click();expect(page.locator('#notice')).to_contain_text('Thread loaded');expect(page.locator('.timeline-hint')).to_contain_text('Only one revision loaded');page.get_by_role('button',name='Find earlier revisions').click();expect(page.locator('#notice')).to_contain_text('Revision discovery finished',timeout=15000);expect(page.locator('.timeline-list .timeitem')).to_have_count(9);expect(page.locator('.timeline h3')).to_contain_text('9 loaded');expect(page.locator('.timeline-preview')).not_to_have_attribute('open','')
    preview=page.locator('.timeline-preview')
    preview.locator('summary').click()
    changelog=preview.locator('.changelog')
    assert changelog.inner_text().count('Long changelog content')==120
    assert changelog.evaluate('e=>e.scrollHeight<=e.clientHeight+1')
    preview.locator('summary').click()
    tl=page.locator('.timeline-list');assert tl.evaluate('(e)=>e.scrollHeight>e.clientHeight');tl.evaluate('(e)=>e.scrollTop=e.scrollHeight');last=tl.locator('.timeitem').last;expect(last).to_contain_text('v1');last.click();expect(page.locator('.timeline .timeitem.on')).to_contain_text('v1');assert tl.evaluate('(e)=>{let a=e.querySelector(".timeitem.on").getBoundingClientRect(),b=e.getBoundingClientRect();return a.top>=b.top-2&&a.bottom<=b.bottom+2}')
    page.get_by_role('button',name='Expand all',exact=True).click();expect(page.locator('.patch-code .tok-type').first).to_contain_text('int');expect(page.locator('.patch-code .tok-function').first).to_contain_text('folio_ref_count');page.get_by_role('button',name='Discussion',exact=True).click();page.get_by_role('button',name='Expand all',exact=True).click();expect(page.locator('.discussion-body blockquote[data-depth="2"]')).to_contain_text('Nested quote');expect(page.locator('.discussion-body strong')).to_contain_text('Review note');expect(page.locator('.discussion-code .tok-keyword').first).to_contain_text('if');assert page.locator('.discussion-body img').count()==0
    quote=page.locator('.quoted-block').first;quote.locator('summary').click();assert not quote.evaluate('(e)=>e.open');quote.locator('summary').click();assert quote.evaluate('(e)=>e.open')
    assert page.locator('#lore-series-reader').evaluate("e=>e.classList.contains('dark')");
    # Verify real computed colors rather than only the presence of the dark class.
    colors=page.locator('#lore-series-reader').evaluate('e=>{const s=getComputedStyle(e);return Object.fromEntries(["--bg","--paper","--ink","--muted","--accent","--code","--quote-bg","--diff-add","--diff-del"].map(k=>[k,s.getPropertyValue(k).trim()]))}')
    assert colors=={'--bg':'#22272e','--paper':'#292f37','--ink':'#ccd4df','--muted':'#a5b1bf','--accent':'#a0badc','--code':'#1c2128','--quote-bg':'#252d37','--diff-add':'#293a32','--diff-del':'#403036'},colors
    def lum(h):
        rgb=[int(h[i:i+2],16)/255 for i in (1,3,5)]
        return sum(w*(c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4) for w,c in zip((.2126,.7152,.0722),rgb))
    for fg in ('--ink','--muted','--accent'):
        for bg in ('--bg','--paper','--code','--quote-bg'):
            a,b=sorted([lum(colors[fg]),lum(colors[bg])]); assert (b+.05)/(a+.05)>=4.5,(fg,bg)
    page.locator('#notice').evaluate("e=>e.textContent='OFFLINE UI REGRESSION — synthetic fixture; 9 revisions'");page.locator('.discussion-body').first.scroll_into_view_if_needed();page.screenshot(path=str(P.parent/'lore-v014-discussion-preview.png'))
    page.locator('.revision-list').get_by_role('button',name='v9 · latest found',exact=True).click();page.get_by_role('button',name='Expand all',exact=True).click();page.locator('.patch-code').last.scroll_into_view_if_needed();page.screenshot(path=str(P.parent/'lore-v014-patch-preview.png'));page.locator('.patch').first.evaluate('e=>e.open=false');page.locator('#lore-series-reader').evaluate('e=>e.scrollTop=0');page.screenshot(path=str(P.parent/'lore-v014-overview.png'))
    page.locator('#theme').click();assert page.locator('#lore-series-reader').evaluate("e=>getComputedStyle(e).getPropertyValue('--bg').trim()")== '#f4f5f2';page.locator('#theme').click();page.set_viewport_size({'width':1000,'height':820});expect(page.locator('.timeline')).to_be_visible();assert not errors,errors;browser.close();print('PASS: 9 revisions, long changelog, independent scrolling, oldest revision selection, C diff, nested quotations, collapse/expand, safe rendering, dark mode, narrow viewport.')
