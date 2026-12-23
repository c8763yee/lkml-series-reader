(function(g){'use strict';const C=g.LoreCore,BASE='https://lore.kernel.org';const memory=new Map(),TTL=10*60*1000;const MiB=1024*1024,SEARCH_TRANSFER_MAX=128*MiB,THREAD_MAX=128*MiB,CACHE_ENTRY_MAX=8*MiB,MEMORY_MAX=32*MiB,DISK_MAX=64*MiB,DISK_ROWS=48,DB_TIMEOUT=3000;let dbPromise;
// Cache v2 uses a fresh database name: orphaned v0.1.7 scripts in other tabs keep
// v1 connections open, which would block a version upgrade indefinitely. Sizes and
// times live in a small 'meta' store, so pruning never loads cached bodies.
function db(){return dbPromise ||= new Promise((resolve,reject)=>{try{indexedDB.deleteDatabase('lore-series-reader-v1')}catch{/* best effort */}let r=indexedDB.open('lore-series-reader-v2',1);r.onupgradeneeded=()=>{r.result.createObjectStore('responses',{keyPath:'key'});r.result.createObjectStore('meta',{keyPath:'key'})};r.onsuccess=()=>{let d=r.result;d.onversionchange=()=>{d.close();dbPromise=null};resolve(d)};r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Cache database blocked'))}).catch(e=>{dbPromise=null;throw e})}
function cacheDB(){let timer;return Promise.race([db(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Cache database timeout')),DB_TIMEOUT)})]).finally(()=>clearTimeout(timer))}
async function readCache(key){if(memory.has(key)){let r=memory.get(key);if(Date.now()-r.time<TTL)return r.data;memory.delete(key)}try{let d=await cacheDB();return await new Promise((res,rej)=>{let r=d.transaction('responses').objectStore('responses').get(key);r.onsuccess=()=>res(r.result&&Date.now()-r.result.time<TTL?r.result.data:null);r.onerror=()=>rej(r.error)})}catch{return null}}
async function writeCache(key,data){if(!(data instanceof ArrayBuffer)||data.byteLength>CACHE_ENTRY_MAX)return;let time=Date.now(),r={key,time,data};memory.delete(key);memory.set(key,r);let memoryBytes=0;for(let x of memory.values())memoryBytes+=x.data.byteLength;while(memory.size>24||memoryBytes>MEMORY_MAX){let k=memory.keys().next().value;memoryBytes-=memory.get(k).data.byteLength;memory.delete(k)}try{let d=await cacheDB(),tx=d.transaction(['responses','meta'],'readwrite'),store=tx.objectStore('responses'),meta=tx.objectStore('meta');store.put(r);meta.put({key,time,size:data.byteLength});let all=meta.getAll();all.onsuccess=()=>{let rows=all.result.sort((a,b)=>b.time-a.time),size=0;for(let [i,x] of rows.entries()){size+=x.size;if(i>=DISK_ROWS||size>DISK_MAX||time-x.time>TTL){store.delete(x.key);meta.delete(x.key)}}}}catch{/* Cache is optional. */}}
class ResponseSizeError extends Error{constructor(stage,max){super(`${stage} exceeds ${max/MiB} MiB limit. ${/thread/i.test(stage)?'Open the original lore thread or download its mbox.':'Narrow the search query or open the original lore search page.'}`);this.name="ResponseSizeError"}}
async function collect(stream,max,stage){let r=stream.getReader(),parts=[],size=0;try{while(true){let {done,value}=await r.read();if(done)break;size+=value.byteLength;if(size>max){try{await r.cancel()}catch{}throw new ResponseSizeError(stage,max)}parts.push(value)}}finally{r.releaseLock()}let out=new Uint8Array(size),i=0;for(let p of parts){out.set(p,i);i+=p.byteLength}return out.buffer}
// Let the site's own top-level page perform verification. Never execute fetched HTML.
class LoreVerificationError extends Error{constructor(url,status){super(`Lore requires browser verification (Anubis, HTTP ${status}).`);this.name='LoreVerificationError';this.url=url;this.status=status;}}
class LoreHTTPError extends Error{constructor(status){super(`Lore returned HTTP ${status}${status===429?' (rate limited; try again later)':''}`);this.name='LoreHTTPError';this.status=status;}}
function challengeHTML(text){return /\bid\s*=\s*["']anubis_(?:challenge|version|base_prefix|public_url)["']|\/\.within\.website\/x\/cmd\/anubis\/|<title[^>]*>[^<]*(?:making sure you.re not a bot|anubis)/i.test(text)}
function verificationURL(url){let u=new URL(url,BASE);if(u.origin!==BASE)throw Error('Invalid lore URL');u.searchParams.delete('x');u.pathname=u.pathname.replace(/\/t\.mbox\.gz$/,'/');u.hash='lore-series-verify';return u.href}
let challengeHandler=null;
function setChallengeHandler(fn){challengeHandler=fn}
// Bound transport and gzip expansion. Search feeds can embed complete mail
// bodies, even though the reader only needs their headers.
function limitStream(max,stage){let size=0;return new TransformStream({transform(chunk,ctrl){size+=chunk.byteLength;if(size>max)throw new ResponseSizeError(stage,max);ctrl.enqueue(chunk)}})}
async function peekStream(stream,n){
 const reader=stream.getReader(),parts=[];let size=0,done=false;
 try{while(size<n){let item=await reader.read();if(item.done){done=true;reader.releaseLock();break}parts.push(item.value);size+=item.value.byteLength}}catch(e){reader.releaseLock();throw e}
 const prefix=new Uint8Array(Math.min(size,n));let pos=0;for(const part of parts){let take=Math.min(part.byteLength,prefix.length-pos);prefix.set(part.subarray(0,take),pos);pos+=take;if(pos===prefix.length)break}
 let index=0;return {prefix,stream:new ReadableStream({async pull(ctrl){if(index<parts.length){let part=parts[index];parts[index++]=null;ctrl.enqueue(part);return}if(done){ctrl.close();return}try{let item=await reader.read();if(item.done){done=true;reader.releaseLock();ctrl.close()}else ctrl.enqueue(item.value)}catch(e){done=true;reader.releaseLock();throw e}},async cancel(reason){if(!done){done=true;try{await reader.cancel(reason)}finally{reader.releaseLock()}}}})};
}
// Parse Atom incrementally into hit metadata. Mail bodies inside entries are
// dropped as they stream past, so no retained-size cap is needed; transport and
// gzip expansion stay bounded by SEARCH_TRANSFER_MAX.
async function collectAtom(stream,base){
 const reader=stream.getReader(),decoder=new TextDecoder('utf-8',{fatal:true}),parser=C.atomStream(base);
 const text=(v,o)=>{try{return decoder.decode(v,o)}catch{throw Error('Lore did not return a valid Atom feed')}};
 try{while(true){let {done,value}=await reader.read();if(done)break;for(let i=0;i<value.byteLength;i+=65536)parser.push(text(value.subarray(i,i+65536),{stream:true}))}parser.push(text());return parser.end()}catch(e){try{await reader.cancel()}catch{}throw e}finally{reader.releaseLock()}
}
async function searchBody(r,u){
 let stream=r.body.pipeThrough(limitStream(SEARCH_TRANSFER_MAX,'Search response'));
 let head=await peekStream(stream,2);stream=head.stream;
 if(head.prefix[0]===31&&head.prefix[1]===139)stream=stream.pipeThrough(new DecompressionStream('gzip')).pipeThrough(limitStream(SEARCH_TRANSFER_MAX,'Decompressed search response'));
 head=await peekStream(stream,65536);stream=head.stream;
 try{let prefix=new TextDecoder().decode(head.prefix),html=/text\/html|application\/xhtml\+xml/i.test(r.headers.get('content-type')||'')||/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[^]*?-->\s*)*(?:<!doctype html|<html\b|<head\b|<body\b)/i.test(prefix);if(html&&challengeHTML(prefix))throw new LoreVerificationError(u.href,r.status);
 // public-inbox answers a query without matches with HTTP 404 and an HTML notice.
 if(r.status===404&&html&&/\[No results found\]/.test(prefix)){try{await stream.cancel()}catch{}return {hits:[],next:null,entryCount:0}}
 if(!r.ok)throw new LoreHTTPError(r.status);if(html)throw Error('Lore returned an unexpected HTML page instead of data (not a recognized Anubis challenge). Open the original lore page.');return await collectAtom(stream,u.href)}catch(e){if(!stream.locked)try{await stream.cancel()}catch{}throw e}
}
async function fetchData(u,{fresh,signal,kind,max}){let ctrl=new AbortController(),abort=()=>ctrl.abort(),timer=setTimeout(abort,kind==='thread'?120000:30000);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();try{let r=await fetch(u.href,{credentials:'same-origin',signal:ctrl.signal,cache:fresh?'reload':'default'});if(r.status===429){try{await r.body?.cancel()}catch{}throw new LoreHTTPError(r.status)}if(!r.body)throw new LoreHTTPError(r.status);if(kind==='search')return await searchBody(r,u);let data=await collect(r.body,max,kind==='thread'?'Thread download':'Search response'),b=new Uint8Array(data);if(b[0]===31&&b[1]===139)data=await collect(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')),max,kind==='thread'?'Decompressed thread':'Decompressed search response');let prefix=new TextDecoder().decode(data.slice(0,65536)),html=/text\/html|application\/xhtml\+xml/i.test(r.headers.get('content-type')||'')||/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[^]*?-->\s*)*(?:<!doctype html|<html\b|<head\b|<body\b)/i.test(prefix);if(html&&challengeHTML(prefix))throw new LoreVerificationError(u.href,r.status);if(!r.ok)throw new LoreHTTPError(r.status);if(html)throw Error('Lore returned an unexpected HTML page instead of data (not a recognized Anubis challenge). Open the original lore page.');return data}finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}}
async function get(url,{fresh=false,signal,kind='search',decode}={}){let u=new URL(url,BASE);if(u.origin!==BASE)throw Error('Invalid lore URL');if(signal?.aborted)throw new DOMException('Aborted','AbortError');let max=kind==='thread'?THREAD_MAX:SEARCH_TRANSFER_MAX;let key=(kind==='search'?'atom-hits-v018:':'validated-v015:')+u.href,cache=fresh?null:await readCache(key);if(signal?.aborted)throw new DOMException('Aborted','AbortError');if(cache&&cache.byteLength<=max){try{return decode(cache)}catch{/* discard logically invalid cache */}}let data;try{data=await fetchData(u,{fresh,signal,kind,max})}catch(e){if(e.name!=='LoreVerificationError'||!challengeHandler||signal?.aborted)throw e;let proceed=await challengeHandler(e,signal);if(signal?.aborted)throw new DOMException('Aborted','AbortError');if(!proceed)throw e;data=await fetchData(u,{fresh:true,signal,kind,max})}
 // Search pages arrive parsed; cache their compact JSON form, never the feed.
 if(kind==='search')data=new TextEncoder().encode(JSON.stringify(data)).buffer;let result=decode(data);void writeCache(key,data);return result}
function page(p){if(!p||!Array.isArray(p.hits)||!Number.isInteger(p.entryCount)||p.entryCount<0||p.next!=null&&typeof p.next!=='string')throw Error('Invalid cached search page');for(let h of p.hits)if(!h||!C.validId(h.id)||typeof h.list!=='string'||!/^[\w.-]+$/.test(h.list)||typeof h.subject!=='string'||typeof h.from!=='string'||typeof h.email!=='string'||typeof h.date!=='number')throw Error('Invalid cached search page');return p}
function searchURL(list,q,offset=0){if(!/^[\w.-]+$/.test(list))throw Error('Invalid mailing list');let u=new URL(`/${list}/`,BASE);u.searchParams.set('q',q);u.searchParams.set('x','A');if(offset)u.searchParams.set('o',offset);return u}
async function search(list,q,offset=0,opts={}){let u=searchURL(list,q,offset);return get(u,{...opts,decode:data=>page(JSON.parse(new TextDecoder().decode(data)))})}
function msgURL(list,id,suffix=''){if(!C.validId(id)||!(/^[\w.-]+$/.test(list)))throw Error('Invalid message link');return `${BASE}/${list}/${encodeURIComponent(id)}/${suffix}`}
async function thread(hit,opts={}){let lists=[...new Set([hit.list||'all','all'])],err;for(let list of lists){try{return await get(msgURL(list,hit.id,'t.mbox.gz'),{...opts,kind:'thread',decode:data=>{let messages=C.parseMbox(data);if(!messages.some(m=>m.id===hit.id))throw Error('Thread missing requested message');return messages.map(m=>({...m,list}))}})}catch(e){if(opts.signal?.aborted||["ResponseSizeError","LoreVerificationError"].includes(e.name)||e.status===429||e.status===403)throw e;err=e}}throw err}
const quote=s=>'"'+String(s).replace(/["\\]/g,' ').replace(/\s+/g,' ').trim()+'"';
// Compose free text and the advanced-search fields into one Xapian query. d: takes
// inclusive UTC days. Free text is wrapped so its OR cannot escape the filters; the
// inner spaces matter, because public-inbox reads d:(\S+) and would swallow a ')'.
function composeQuery(text,f={}){
 let parts=[],field=(prefix,v)=>{let q=quote(v??'');if(/[\p{L}\p{N}]/u.test(q))parts.push(prefix+q)},day=v=>/^\d{4}-\d\d-\d\d$/.test(v||'')?v.replace(/-/g,''):'';
 // A pasted "Name <address>" is matched by its address.
 field('f:',/<([^<>\s]+@[^<>\s]+)>/.exec(f.author||'')?.[1]??f.author);field('s:',f.subject);field('dfn:',f.file);
 let from=day(f.from),to=day(f.to);if(from||to)parts.push(`d:${from}..${to}`);
 if(f.patches)parts.push('s:PATCH');
 let q=parts.join(' AND ');text=String(text||'').trim();
 // Xapian rejects a group holding only exclusions ("-net"), so attach those directly.
 if(text)q=!q?text:/^(?:-|NOT\s)/.test(text)&&!/\sX?OR\s/.test(text)?`${q} ${text}`:`${q} AND ( ${text} )`;
 // Phrases, not a bare s:Re, so patches titled "re-enable ..." are kept.
 return f.patches?q+' AND NOT s:"Re PATCH" AND NOT s:"Re RFC PATCH"':q}
g.LoreAPI={search,thread,msgURL,quote,composeQuery,challengeHTML,verificationURL,setChallengeHandler};})(globalThis);
