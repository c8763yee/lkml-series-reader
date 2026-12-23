const {test}=require('node:test'), assert=require('node:assert/strict');
const {gzipSync}=require('node:zlib');
require('../core.js');require('../api.js');
const A=globalThis.LoreAPI, MiB=1024*1024;
const id='large@example.org', hit={id,list:'linux-mm'};
const line='+test payload\n';
const mbox=Buffer.from(Array.from({length:18},(_,i)=>`From mboxrd@z Thu Jan  1 00:00:00 1970\nFrom: Alice <alice@example.org>\nSubject: [PATCH  ${i+1}/18] mm: test\nMessage-ID: <${i?'large-'+i+'@example.org':id}>\n\n${line.repeat(Math.ceil(MiB/line.length))}\n`).join(''));
test('thread >16 MiB: parse all messages, no cache for large plain/gzip bodies',async()=>{
 let calls=0;globalThis.fetch=async()=>{calls++;return new Response(calls===1?mbox:gzipSync(mbox))};
 for(let i=0;i<2;i++){let result=await A.thread(hit);assert.equal(result.length,18);assert.equal(result[0].id,id);assert.ok(result[17].body.length>=MiB)}assert.equal(calls,2);
});
const feedStart='<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>MGLRU &amp; MM</title><link href="https://lore.kernel.org/all/large@example.org/"/>';
const feedEnd='</entry><link rel="next" href="?o=50"/></feed>';
const metadata=feedStart+feedEnd;
const largeAtom=feedStart+'<content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">'+('a'.repeat(18*MiB))+'<![CDATA[</content><entry>]]><!-- </content> --><span title="a>b">x</span></div></content><summary>ignored</summary>'+feedEnd;
const largeHit={id,list:'all',subject:'MGLRU & MM',from:'',email:'',date:0};
test('large Atom plain and gzip: stream hits, skip body, preserve pagination',async()=>{
 let calls=0;for(const body of [Buffer.from(largeAtom),gzipSync(largeAtom)]){globalThis.fetch=async()=>{calls++;let i=0;return new Response(new ReadableStream({pull(c){if(i>=body.length)c.close();else{let end=Math.min(i+4093,body.length);c.enqueue(body.subarray(i,end));i=end}}}))};let result=await A.search('all','large Atom',0,{fresh:true});assert.deepEqual(result,{hits:[largeHit],next:'?o=50',entryCount:1})}assert.equal(calls,2);
});
test('Atom scanner handles 1-byte chunks, UTF-8, split entities, CRLF, prefixes and self-closing content',async()=>{
 let input='<?xml version="1.0"?>\r\n<a:feed xmlns:a="http://www.w3.org/2005/Atom"><a:entry><a:title>中文 &amp; MGLRU\r\nnext</a:title><a:content src="x"/><a:summary><![CDATA[skip <a:title>]]></a:summary><a:author><a:name>A &#x4e2d;</a:name><a:email>a@example.org</a:email></a:author><a:updated>2026-12-15T12:00:00Z</a:updated><a:link href="https://lore.kernel.org/linux-mm/large@example.org/?a=1&amp;b=2"/></a:entry></a:feed>';
 let body=Buffer.from(input),i=0;globalThis.fetch=async()=>new Response(new ReadableStream({pull(c){if(i>=body.length)c.close();else c.enqueue(body.subarray(i,++i))}}));
 assert.deepEqual(await A.search('all','split Atom',0,{fresh:true}),{hits:[{id,list:'linux-mm',subject:'中文 & MGLRU\nnext',from:'A 中',email:'a@example.org',date:Date.parse('2026-12-15T12:00:00Z')}],next:null,entryCount:1});
});
test('Atom metadata above 16 MiB is accepted; oversized fields are truncated',async()=>{
 let entry=n=>`<entry><title>${'t'.repeat(8192)}</title><author><name>${'n'.repeat(4096)}</name></author><link href="https://lore.kernel.org/all/m${n}@example.org/"/></entry>`;
 let feed='<feed><entry><title>'+'a'.repeat(17*MiB)+'</title><title>second title ignored</title><link href="https://lore.kernel.org/all/large@example.org/"/></entry>'+Array.from({length:1600},(_,n)=>entry(n)).join('')+'</feed>';
 globalThis.fetch=async()=>new Response(feed);let result=await A.search('all','metadata size',0,{fresh:true});
 assert.equal(result.entryCount,1601);assert.equal(result.hits.length,1601);assert.equal(result.hits[0].subject,'a'.repeat(16384));assert.equal(result.hits[1].subject.length,8192);assert.equal(result.hits[1].from.length,4096);assert.equal(result.hits[1600].id,'m1599@example.org');
});
test('Atom entry count is bounded per page',async()=>{globalThis.fetch=async()=>new Response('<feed>'+'<entry><link href="https://lore.kernel.org/all/x@example.org/"/></entry>'.repeat(10001)+'</feed>');await assert.rejects(A.search('all','entry cap',0,{fresh:true}),{name:'ResponseSizeError',message:/10000 entries/})});
test('Atom rejects undefined entities, invalid code points and invalid UTF-8',async()=>{
 for(let bad of ['&nbsp;','&#0;','&#x110000;','& x']){globalThis.fetch=async()=>new Response(feedStart.replace('MGLRU &amp; MM','MGLRU '+bad)+feedEnd);await assert.rejects(A.search('all','entity '+bad,0,{fresh:true}),/valid Atom feed/,bad)}
 globalThis.fetch=async()=>new Response(Buffer.concat([Buffer.from(feedStart),Buffer.from([0xff,0xfe]),Buffer.from(feedEnd)]));await assert.rejects(A.search('all','bad utf8',0,{fresh:true}),/valid Atom feed/);
});
test('search page is cached as validated metadata, not as the feed',async()=>{
 let calls=0;globalThis.fetch=async()=>{calls++;return new Response(largeAtom)};
 let first=await A.search('all','cache me'),second=await A.search('all','cache me');assert.equal(calls,1);assert.deepEqual(second,first);assert.deepEqual(second.hits,[largeHit]);
});
test('Atom wire and gzip expansion retain a 128 MiB cap',async()=>{let calls=0;globalThis.fetch=async()=>{calls++;let i=0,chunk=new Uint8Array(MiB).fill(97);return new Response(new ReadableStream({pull(c){if(i++===0)c.enqueue(Buffer.from(feedStart+'<content>'));else c.enqueue(chunk)}}))};await assert.rejects(A.search('all','wire cap',0,{fresh:true}),/Search response exceeds 128 MiB/);assert.equal(calls,1);let data=gzipSync(feedStart+'<content>'+'a'.repeat(129*MiB)+'</content>'+feedEnd);globalThis.fetch=async()=>new Response(data);await assert.rejects(A.search('all','gzip cap',0,{fresh:true}),/Decompressed search response exceeds 128 MiB/)});
test('Atom truncated discarded body is rejected',async()=>{globalThis.fetch=async()=>new Response(feedStart+'<content><div>incomplete');await assert.rejects(A.search('all','truncated Atom',0,{fresh:true}),/valid Atom feed/)});
test('thread raw cap, cancellation and no cross-list retry',async()=>{let calls=0,cancelled=false;globalThis.fetch=async()=>{calls++;let chunk=new Uint8Array(MiB);return new Response(new ReadableStream({pull(c){c.enqueue(chunk)},cancel(){cancelled=true}}))};await assert.rejects(A.thread(hit,{fresh:true}),/Thread download exceeds 128 MiB/);assert.equal(calls,1);assert.ok(cancelled)});
test('thread gzip expansion cap',async()=>{let calls=0;let data=gzipSync(Buffer.alloc(129*MiB));globalThis.fetch=async()=>{calls++;return new Response(data)};await assert.rejects(A.thread(hit,{fresh:true}),/Decompressed thread exceeds 128 MiB/);assert.equal(calls,1)});

const challenge='<!-- server challenge --><html><head><title>Making sure you\'re not a bot!</title></head><body><script id="anubis_challenge" type="application/json">{}</script></body></html>';
const tiny='From mboxrd@z Thu Jan  1 00:00:00 1970\nFrom: Alice <alice@example.org>\nSubject: [PATCH] mm: test\nMessage-ID: <large@example.org>\n\nTest body.\n';
test('Anubis: wait for user, retry exact URL once with fresh cache and same-origin cookies',async()=>{
 let calls=[],release;globalThis.fetch=async(u,options)=>{calls.push([u,options]);return calls.length===1?new Response(challenge,{status:403,headers:{'Content-Type':'text/html'}}):new Response(tiny)};
 A.setChallengeHandler((error)=>new Promise(resolve=>{assert.equal(error.name,'LoreVerificationError');assert.equal(new URL(A.verificationURL(error.url)).hash,'#lore-series-verify');release=resolve}));
 try{let result=A.thread(hit,{fresh:true});while(!release)await new Promise(r=>setTimeout(r,5));assert.equal(calls.length,1);release(true);assert.equal((await result)[0].id,id);assert.equal(calls.length,2);assert.equal(calls[0][0],calls[1][0]);assert.equal(calls[1][1].credentials,'same-origin');assert.equal(calls[1][1].cache,'reload')}finally{A.setChallengeHandler(null)}
});
test('repeated challenge stops without cross-list fallback or endless retries',async()=>{
 let calls=0,prompts=0;globalThis.fetch=async()=>{calls++;return new Response(challenge,{status:200})};A.setChallengeHandler(async()=>{prompts++;return true});try{await assert.rejects(A.thread(hit,{fresh:true}),{name:'LoreVerificationError'});assert.equal(calls,2);assert.equal(prompts,1)}finally{A.setChallengeHandler(null)}
});
test('cancel verification does not retry, and challenge is not cached',async()=>{
 const h={id:'cancel@example.org',list:'all'};let calls=0;globalThis.fetch=async()=>{calls++;return new Response(challenge)};A.setChallengeHandler(async()=>false);try{await assert.rejects(A.thread(h),{name:'LoreVerificationError'});await assert.rejects(A.thread(h),{name:'LoreVerificationError'});assert.equal(calls,2)}finally{A.setChallengeHandler(null)}
});
test('unrelated HTML and HTTP 429 are not verification prompts',async()=>{
 let prompts=0;A.setChallengeHandler(async()=>{prompts++;return true});try{globalThis.fetch=async()=>new Response('<html><title>Server error</title></html>',{headers:{'Content-Type':'text/html'}});await assert.rejects(A.search('all','generic HTML test',0,{fresh:true}),/unexpected HTML/);globalThis.fetch=async()=>new Response(challenge,{status:429});await assert.rejects(A.search('all','rate limit test',0,{fresh:true}),/429/);assert.equal(prompts,0)}finally{A.setChallengeHandler(null)}
});

// Shapes taken from public-inbox WwwAtomStream.pm / SearchView.pm: newlines inside
// tags, title type="html", the header emitted with the first entry only, a bare
// </feed> past the last result, and HTTP 404 HTML when nothing matches.
const piEntry=(n,subject)=>`<entry><author><name>Yu Zhao</name><email>yuzhao@google.com</email></author><title\ntype="html">${subject}</title><updated>2022-03-09T01:12:00Z</updated><link\nhref="https://lore.kernel.org/all/m${n}@google.com/"/><id>urn:uuid:${n}</id><thr:in-reply-to\nref="urn:uuid:0"\nhref="https://lore.kernel.org/all/c@google.com/"/><content\ntype="xhtml"><div\nxmlns="http://www.w3.org/1999/xhtml"><pre\nstyle="white-space:pre-wrap">On x, y wrote:\n&gt; quoted &#38; \\x1b &#20013;\n<a\nhref="https://lore.kernel.org/all/x/">link</a> <b>diff</b></pre></div></content></entry>`;
const piFeed=entries=>`<?xml version="1.0" encoding="us-ascii"?>\n<feed\nxmlns="http://www.w3.org/2005/Atom"\nxmlns:thr="http://purl.org/syndication/thread/1.0"><title\ntype="html">f:&#34;yuzhao@google.com&#34; AND s:MGLRU - search results</title><link\nrel="alternate"\ntype="text/html"\nhref="https://lore.kernel.org/all/?q=f:%22yuzhao@google.com%22+AND+s:MGLRU"/><link\nrel="self"\nhref="https://lore.kernel.org/all/?q=f:%22yuzhao@google.com%22+AND+s:MGLRU&amp;x=A"/><id>urn:uuid:q</id><updated>2026-12-24T00:00:00Z</updated>`+entries+'</feed>';
test('public-inbox search Atom, bare </feed> page past the end, and 404 no-results page',async()=>{
 const pages={0:piFeed(piEntry(1,'[PATCH v9 01/14] mm: x &#38; y')+piEntry(2,'Re: [PATCH v9 01/14] mm: x')),2:'</feed>'};
 globalThis.fetch=async input=>{let u=new URL(input),o=Number(u.searchParams.get('o')||0),q=u.searchParams.get('q');if(q==='nothing')return new Response('<html><head><title>nothing - search results</title></head><body><pre>\n[No results found]</pre><hr></body></html>',{status:404,headers:{'content-type':'text/html; charset=UTF-8'}});return new Response(pages[o],{headers:{'content-type':'application/atom+xml'}})};
 let first=await A.search('all','pi',0,{fresh:true});assert.equal(first.entryCount,2);assert.deepEqual(first.hits.map(h=>[h.id,h.subject,h.from,h.email]),[['m1@google.com','[PATCH v9 01/14] mm: x & y','Yu Zhao','yuzhao@google.com'],['m2@google.com','Re: [PATCH v9 01/14] mm: x','Yu Zhao','yuzhao@google.com']]);assert.equal(first.next,null);
 assert.deepEqual(await A.search('all','pi',2,{fresh:true}),{hits:[],next:null,entryCount:0});
 assert.deepEqual(await A.search('all','nothing',0,{fresh:true}),{hits:[],next:null,entryCount:0});
 globalThis.fetch=async()=>new Response('<html><body>Not found</body></html>',{status:404,headers:{'content-type':'text/html'}});await assert.rejects(A.search('all','other 404',0,{fresh:true}),/HTTP 404/);
});
test('advanced search fields compose one Xapian query',()=>{
 const q=A.composeQuery;
 assert.equal(q('  MGLRU '),'MGLRU');assert.equal(q('a OR b',{author:' ',from:'',patches:false}),'a OR b');assert.equal(q('',{}),'');
 assert.equal(q('a OR b',{author:'Alice Doe',from:'2026-01-02',to:'2026-03-04'}),'f:"Alice Doe" AND d:20260102..20260304 AND ( a OR b )');
 assert.equal(q('',{from:'2026-01-02'}),'d:20260102..');assert.equal(q('',{to:'2026-01-02'}),'d:..20260102');
 assert.equal(q('',{author:'Alice Doe <alice@example.org>'}),'f:"alice@example.org"');
 assert.equal(q('',{subject:'fix "x" OR y',file:'mm/vmscan.c'}),'s:"fix x OR y" AND dfn:"mm/vmscan.c"');
 assert.equal(q('mm',{patches:true}),'s:PATCH AND ( mm ) AND NOT s:"Re PATCH" AND NOT s:"Re RFC PATCH"');
 assert.equal(q('-net',{author:'Alice'}),'f:"Alice" -net');assert.equal(q('NOT net',{author:'Alice'}),'f:"Alice" NOT net');assert.equal(q('-net OR mm',{author:'Alice'}),'f:"Alice" AND ( -net OR mm )');
 // Punctuation-only fields and malformed dates are not filters.
 assert.equal(q('mm',{author:'"',subject:'--',from:'2026-1-2',to:'junk'}),'mm');
});
