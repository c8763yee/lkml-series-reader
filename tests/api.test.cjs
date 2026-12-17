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
test('search retains 16 MiB cap',async()=>{globalThis.fetch=async()=>new Response(mbox);await assert.rejects(A.search('all','test'),/Search response exceeds 16 MiB/)});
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
