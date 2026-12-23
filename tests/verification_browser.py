"""Offline Chromium integration of the UI pause/retry flow.
Fetch and native verification are fixtures: no real Anubis or cookie is used.
"""
from pathlib import Path
import json
from playwright.sync_api import sync_playwright, expect
EXT=Path(__file__).resolve().parents[1]
BASE='https://lore.kernel.org'; ID='v9-fixture@example.org'
ATOM=f'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>[PATCH v9 0/1] mm: fixture</title><link href="{BASE}/all/{ID}/"/><author><name>Test Author</name><email>test@example.org</email></author><updated>2026-12-15T00:00:00Z</updated></entry></feed>'
MBOX=f'From mboxrd@z Thu Jan 1 00:00:00 1970\nFrom: Test Author <test@example.org>\nDate: Tue, 15 Dec 2026 00:00:00 +0000\nSubject: [PATCH v9 0/1] mm: fixture\nMessage-ID: <{ID}>\n\nFixture.\nchange-id: fixture-v9\n'
CHALLENGE='<!doctype html><html><title>Making sure you\'re not a bot!</title><script id="anubis_challenge" type="application/json">{}</script><body>Verification fixture</body></html>'
fixture=json.dumps({'atom':ATOM,'mbox':MBOX,'challenge':CHALLENGE,'empty':'<feed xmlns="http://www.w3.org/2005/Atom"/>'})
mock='const fixture='+fixture+''';globalThis.verified=false;globalThis.requests=[];globalThis.protectDiscovery=false;globalThis.fetch=async(input,opts)=>{let u=new URL(input);requests.push({url:u.href,cache:opts.cache,credentials:opts.credentials});if(u.searchParams.get('x')==='A'){if(!verified||(protectDiscovery&&u.searchParams.get('q')!=='MGLRU'))return new Response(fixture.challenge,{status:403,headers:{'content-type':'text/html'}});return new Response(u.searchParams.has('o')||u.searchParams.get('q')!=='MGLRU'?fixture.empty:fixture.atom,{headers:{'content-type':'application/atom+xml'}})}if(u.pathname.endsWith('/t.mbox.gz'))return new Response(fixture.mbox);throw Error('Unexpected fetch '+u.href)};'''
reader=(EXT/'reader.js').read_text().replace('loc=new URL(location.href)','loc=new URL(globalThis.testurl)').replace('location.origin','loc.origin').replace("let css=document.createElement('link');css.rel='stylesheet';css.href=chrome.runtime.getURL('reader.css');","let css=document.createElement('style');css.textContent=globalThis.testcss;")
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=(__import__('os').environ.get('CHROMIUM_PATH') or ('/usr/bin/chromium' if __import__('os').path.exists('/usr/bin/chromium') else None)),headless=True,args=['--no-sandbox']);page=browser.new_page(viewport={'width':1400,'height':900});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content('<html><body>Original lore fixture</body></html>');page.evaluate('(x)=>{globalThis.testurl=x[0];globalThis.testcss=x[1]}',[BASE+'/all/?q=MGLRU',(EXT/'reader.css').read_text()]);
    for source in [mock,*[(EXT/n).read_text() for n in ('core.js','api.js','message-render.js')],reader]:page.add_script_tag(content=source)
    expect(page.locator('#notice')).to_contain_text('requires Anubis verification');assert page.locator('#lore-series-reader').evaluate("e=>e.classList.contains('dark')");assert len(page.evaluate('requests'))==1
    a=page.get_by_role('link',name='Open verification ↗');assert a.get_attribute('href')==BASE+'/all/?q=MGLRU#lore-series-verify';assert a.get_attribute('target')=='_blank'
    page.evaluate('verified=true');page.get_by_role('button',name='Retry request').click();expect(page.locator('#notice')).to_contain_text('Search loaded');expect(page.locator('#counts')).to_contain_text('0 loaded messages');page.locator('#results button[data-action=hit]').first.click();expect(page.locator('#notice')).to_contain_text('Thread loaded');req=page.evaluate('requests');assert req[0]['url']==req[1]['url'] and req[1]['cache']=='reload' and req[1]['credentials']=='same-origin'
    # Cancel stops discovery without clearing the already displayed v9.
    page.evaluate('protectDiscovery=true');page.get_by_role('button',name='Find revisions',exact=True).click();expect(page.locator('#notice')).to_contain_text('requires Anubis verification');n=len(page.evaluate('requests'));page.get_by_role('button',name='Cancel',exact=True).click();expect(page.locator('#notice')).to_contain_text('Lore requires browser verification');assert len(page.evaluate('requests'))==n;expect(page.locator('.timeline-list')).to_contain_text('v9')
    page.get_by_role('button',name='Find revisions',exact=True).click();expect(page.get_by_role('button',name='Retry request')).to_be_visible();page.evaluate('protectDiscovery=false');page.get_by_role('button',name='Retry request').click();expect(page.locator('#notice')).to_contain_text('Revision discovery finished');assert not errors,errors
    page.locator('#theme').click();assert not page.locator('#lore-series-reader').evaluate("e=>e.classList.contains('dark')")
    browser.close();print('PASS: offline challenge pause, native-tab link, exact request retry, discovery cancel and resume, dark default, no JS errors.')
