// Usage: node --expose-gc tests/mbox_bench.cjs /path/to/v0.1.5/core.js
const path=require('node:path'), assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const current=require('../core.js');
if(!process.argv[2]) throw Error('Supply baseline core.js path');
const baseline=require(path.resolve(process.argv[2]));
const line='+static unsigned long count = 42; /* synthetic payload */\n';
const payload=line.repeat(Math.ceil(1024*1024/line.length));
const input=Buffer.from(Array.from({length:4},(_,i)=>`From mboxrd@z Thu Jan 1 00:00:00 1970\nFrom: Test <test@example.org>\nSubject: [PATCH ${i+1}/4] mm: synthetic\nMessage-ID: <bench-${i}@example.org>\n\n${payload}\n`).join(''));
const raw=input.buffer.slice(input.byteOffset,input.byteOffset+input.byteLength);
assert.deepEqual(current.parseMbox(raw),baseline.parseMbox(raw));
const times={baseline:[],current:[]};
for(let i=0;i<4;i++)for(let [key,mod] of (i%2?[['current',current],['baseline',baseline]]:[['baseline',baseline],['current',current]])){
 global.gc?.(); const t=performance.now();const m=mod.parseMbox(raw);const ms=performance.now()-t;assert.equal(m.length,4);if(i>=1)times[key].push(ms);
}
function median(a){return [...a].sort((a,b)=>a-b)[Math.floor(a.length/2)]}
console.log(JSON.stringify({node:process.version,bytes:input.length,messages:4,warmup:1,iterations:3,median_ms:{baseline:median(times.baseline),current:median(times.current)},samples_ms:times},null,2));
