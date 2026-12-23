"""Offline reconstruction from published cover metadata, not a real lore response.
Seed ONLY v8. Exact title query cannot return earlier renamed covers. Broad query
matches title terms; returns all four covers plus a synthetic unrelated v1.
"""
from pathlib import Path
import json,gzip,base64,datetime as dt
from email.utils import format_datetime
from xml.sax.saxutils import escape
from urllib.parse import quote
from playwright.sync_api import sync_playwright,expect
P=Path(__file__).resolve().parents[1]; OUT=P.parent; BASE='https://lore.kernel.org'; DATA=json.loads((P/'tests/rename-metadata.json').read_text())
threads={}; messages={}; covers=[]
for v in DATA:
    id=v.get('id',f'cover-v{v["v"]}@fixture.invalid'); stamp=format_datetime(dt.datetime.fromisoformat(v['date'])); rows=[]
    for i,t in enumerate([v['title'],*v['patches']]):
        mid=id if not i else f'v{v["v"]}-p{i}@fixture.invalid'; sub=f'[PATCH v{v["v"]} {i:02}/{len(v["patches"])}] {t}'; body=v['body'] if not i else '[Metadata only: patch content not retrieved.]'; rows.append('From mboxrd@z Thu Jan  1 00:00:00 1970\n'+f'From: Yu Zhao <yuzhao@google.com>\nDate: {stamp}\nSubject: {sub}\nMessage-ID: <{mid}>\n'+(f'In-Reply-To: <{id}>\n' if i else '')+'\n'+body+'\n\n');messages[mid]=id
        if not i:covers.append({'id':id,'subject':sub,'date':v['date'],'source':v['source']})
    threads[id]=base64.b64encode(gzip.compress(''.join(rows).encode())).decode()
def atom(items):
    return '<feed xmlns="http://www.w3.org/2005/Atom">'+''.join(f'<entry><title>{escape(m["subject"])}</title><link href="{BASE}/all/{m["id"]}/"/><author><name>Yu Zhao</name><email>yuzhao@google.com</email></author><updated>{m["date"]}</updated></entry>' for m in items)+'</feed>'
fixture={'seed':atom([covers[-1]]),'broad':atom(covers[::-1]),'empty':'</feed>','ids':messages,'threads':threads,'sources':{m['id']:m['source'] for m in covers}}
mock='const fixture='+json.dumps(fixture)+''';globalThis.requests=[];globalThis.fetch=async input=>{let u=new URL(input);requests.push(u.href);if(u.searchParams.get('x')==='A'){let q=u.searchParams.get('q')||'';return new Response(u.searchParams.has('o')?fixture.empty:q.includes('s:"LRU"')&&q.includes('d:')?fixture.broad:q.includes('Multi-Gen LRU Framework')?fixture.seed:fixture.empty)}if(u.pathname.endsWith('/t.mbox.gz')){let id=decodeURIComponent(u.pathname.split('/')[2]),key=fixture.ids[id];if(!key)throw Error('Not in metadata replay');return new Response(Uint8Array.from(atob(fixture.threads[key]),c=>c.charCodeAt(0)))}throw Error('Offline replay')};'''
reader=(P/'reader.js').read_text().replace('loc=new URL(location.href)','loc=new URL(globalThis.testurl)').replace('location.origin','loc.origin').replace("let css=document.createElement('link');css.rel='stylesheet';css.href=chrome.runtime.getURL('reader.css');","let css=document.createElement('style');css.textContent=globalThis.testcss;")
reader=reader.replace('<span class="tag">v0.1.4</span>','<span class="tag">OFFLINE METADATA REPLAY</span>')
reader=reader.replace("const link=(m,text='Original ↗')=>", "const link=(m,text='Original ↗')=>fixture.sources[m.id]?`<a href=\"${esc(fixture.sources[m.id])}\" target=\"_blank\" rel=\"noopener noreferrer\">Published cover ↗</a>`:m.id.endsWith('@fixture.invalid')?'[metadata fixture]':")
reader=reader.replace("$('notice').textContent=state.status", "$('notice').textContent='REPLAY — reconstructed headers; no patch diff or complete review threads. | '+state.status")
html='<!doctype html><html><head><meta charset="utf-8"><title>MGLRU rename discovery — offline replay</title></head><body><p>Offline replay. Source: four published cover letters; no live query.</p><script>globalThis.testurl='+json.dumps(BASE+'/all/?q='+quote('s:"Multi-Gen LRU Framework"'))+';globalThis.testcss='+json.dumps((P/'reader.css').read_text())+';</script>'
for src in [mock,(P/'core.js').read_text(),(P/'api.js').read_text(),(P/'message-render.js').read_text(),reader]:html+='<script>'+src.replace('</script','<\\/script')+'</script>'
html+='</body></html>'; (OUT/'mglru-rename-replay.html').write_text(html)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=(__import__('os').environ.get('CHROMIUM_PATH') or ('/usr/bin/chromium' if __import__('os').path.exists('/usr/bin/chromium') else None)),headless=True,args=['--no-sandbox']); page=browser.new_page(viewport={'width':1650,'height':1200}); errors=[];page.on('pageerror',lambda e:errors.append(str(e))); page.set_content(html)
    expect(page.locator('#notice')).to_contain_text('Search loaded');expect(page.locator('#counts')).to_contain_text('0 loaded messages');page.locator('#results button[data-action=hit]').first.click();expect(page.locator('#notice')).to_contain_text('Thread loaded');expect(page.locator('#counts')).to_contain_text('15 loaded messages');page.get_by_role('button',name='Find revisions',exact=True).click();expect(page.locator('#notice')).to_contain_text('Revision discovery finished',timeout=15000);expect(page.locator('#main')).to_contain_text('4 discovered revisions');expect(page.locator('#counts')).to_contain_text('60 loaded messages');expect(page.locator('#timeline')).to_contain_text('J=0.625');expect(page.locator('#timeline')).to_contain_text('J=0.500');expect(page.locator('#timeline')).to_contain_text('No recognized earlier-version text');
    page.locator('.revision-list').get_by_role('button',name='v2',exact=True).click();expect(page.locator('#main')).to_contain_text('Original revision title: Multigenerational LRU Framework');expect(page.locator('#timeline')).to_contain_text('v1 ·');page.get_by_role('button',name='Collapse all',exact=True).click();page.screenshot(path=str(OUT/'mglru-rename-v2.png'));assert not errors,errors
    print('PASS: v8 seed -> broad query -> 4 historical revisions / 60 messages; both rename scores and v2 history reference visible; zero JS errors.'); browser.close()
