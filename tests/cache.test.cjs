// A held v1 connection or a stuck IndexedDB open must never stall network requests.
const {test}=require('node:test'),assert=require('node:assert/strict');
require('../core.js');require('../api.js');
const A=globalThis.LoreAPI;
const feed=n=>`<feed><entry><title>t</title><link href="https://lore.kernel.org/all/m${n}@example.org/"/></entry></feed>`;
test('blocked cache database falls back to the network',async()=>{
 let opened=[];globalThis.indexedDB={deleteDatabase(){},open(name){opened.push(name);let r={};setTimeout(()=>r.onblocked?.());return r}};
 globalThis.fetch=async()=>new Response(feed(1));assert.equal((await A.search('all','blocked')).hits[0].id,'m1@example.org');assert.deepEqual(opened.slice(0,1),['lore-series-reader-v2']);
});
test('a cache database that never opens times out instead of hanging',async()=>{
 globalThis.indexedDB={deleteDatabase(){},open(){return {}}};globalThis.fetch=async()=>new Response(feed(2));
 let t=Date.now();assert.equal((await A.search('all','stuck')).hits[0].id,'m2@example.org');assert.ok(Date.now()-t<10000);
});
