(function(g){'use strict';const C=g.LoreCore,BASE='https://lore.kernel.org';const memory=new Map(),TTL=10*60*1000;const MiB=1024*1024,SEARCH_MAX=16*MiB,SEARCH_TRANSFER_MAX=128*MiB,THREAD_MAX=128*MiB,CACHE_ENTRY_MAX=8*MiB,MEMORY_MAX=32*MiB;let dbPromise;
function db(){return dbPromise ||= new Promise((resolve,reject)=>{let r=indexedDB.open('lore-series-reader-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('responses',{keyPath:'key'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function readCache(key){if(memory.has(key)){let r=memory.get(key);if(Date.now()-r.time<TTL)return r.data;memory.delete(key)}try{let d=await db();return await new Promise((res,rej)=>{let r=d.transaction('responses').objectStore('responses').get(key);r.onsuccess=()=>res(r.result&&Date.now()-r.result.time<TTL?r.result.data:null);r.onerror=()=>rej(r.error)})}catch{return null}}
async function writeCache(key,data){if(data.byteLength>CACHE_ENTRY_MAX)return;let r={key,time:Date.now(),data};memory.delete(key);memory.set(key,r);let memoryBytes=[...memory.values()].reduce((n,x)=>n+x.data.byteLength,0);while(memory.size>24||memoryBytes>MEMORY_MAX){let k=memory.keys().next().value;memoryBytes-=memory.get(k).data.byteLength;memory.delete(k)}try{let d=await db(),tx=d.transaction('responses','readwrite'),store=tx.objectStore('responses');store.put(r);let all=store.getAll();all.onsuccess=()=>{let rows=all.result.sort((a,b)=>b.time-a.time),size=0;for(let [i,x] of rows.entries()){size+=x.data.byteLength;if(i>=48||size>64*1024*1024||Date.now()-x.time>TTL)store.delete(x.key)}}}catch{/* Cache is optional. */}}
class ResponseSizeError extends Error{constructor(stage,max){super(`${stage} exceeds ${max/MiB} MiB limit. ${/thread/i.test(stage)?'Open the original lore thread or download its mbox.':'Narrow the search query or open the original lore search page.'}`);this.name="ResponseSizeError"}}
async function collect(stream,max,stage){let r=stream.getReader(),parts=[],size=0;try{while(true){let {done,value}=await r.read();if(done)break;size+=value.byteLength;if(size>max){try{await r.cancel()}catch{}throw new ResponseSizeError(stage,max)}parts.push(value)}}finally{r.releaseLock()}let out=new Uint8Array(size),i=0;for(let p of parts){out.set(p,i);i+=p.byteLength}return out.buffer}
// Let the site's own top-level page perform verification. Never execute fetched HTML.
class LoreVerificationError extends Error{constructor(url,status){super(`Lore requires browser verification (Anubis, HTTP ${status}).`);this.name='LoreVerificationError';this.url=url;this.status=status;}}
class LoreHTTPError extends Error{constructor(status){super(`Lore returned HTTP ${status}${status===429?' (rate limited; try again later)':''}`);this.name='LoreHTTPError';this.status=status;}}
function challengeHTML(text){return /\bid\s*=\s*["']anubis_(?:challenge|version|base_prefix|public_url)["']|\/\.within\.website\/x\/cmd\/anubis\/|<title[^>]*>[^<]*(?:making sure you.re not a bot|anubis)/i.test(text)}
function verificationURL(url){let u=new URL(url,BASE);if(u.origin!==BASE)throw Error('Invalid lore URL');u.searchParams.delete('x');u.pathname=u.pathname.replace(/\/t\.mbox\.gz$/,'/');u.hash='lore-series-verify';return u.href}
let challengeHandler=null;
function setChallengeHandler(fn){challengeHandler=fn}
// Bound transport separately from retained Atom metadata. Search feeds can
// embed complete mail bodies, even though the reader only needs their headers.
function limitStream(max,stage){let size=0;return new TransformStream({transform(chunk,ctrl){size+=chunk.byteLength;if(size>max)throw new ResponseSizeError(stage,max);ctrl.enqueue(chunk)}})}
async function peekStream(stream,n){
 const reader=stream.getReader(),parts=[];let size=0,done=false;
 try{while(size<n){let item=await reader.read();if(item.done){done=true;reader.releaseLock();break}parts.push(item.value);size+=item.value.byteLength}}catch(e){reader.releaseLock();throw e}
 const prefix=new Uint8Array(Math.min(size,n));let pos=0;for(const part of parts){let take=Math.min(part.byteLength,prefix.length-pos);prefix.set(part.subarray(0,take),pos);pos+=take;if(pos===prefix.length)break}
 let index=0;return {prefix,stream:new ReadableStream({async pull(ctrl){if(index<parts.length){let part=parts[index];parts[index++]=null;ctrl.enqueue(part);return}if(done){ctrl.close();return}try{let item=await reader.read();if(item.done){done=true;reader.releaseLock();ctrl.close()}else ctrl.enqueue(item.value)}catch(e){done=true;reader.releaseLock();throw e}},async cancel(reason){if(!done){done=true;try{await reader.cancel(reason)}finally{reader.releaseLock()}}}})};
}
// Project public-inbox Atom to metadata XML without building a DOM for mail
// bodies. Track XML markup, including quoted attributes, comments and CDATA,
// across arbitrary chunk boundaries. DOMParser validates the retained XML.
async function collectAtom(stream,max){
 const reader=stream.getReader(),decoder=new TextDecoder('utf-8',{fatal:true}),encoder=new TextEncoder();
 const stack=[],parts=[];let buf='',skipDepth=0,special='',length=0;
 const invalid=()=>Error('Lore did not return a valid Atom feed');
 const local=name=>name.split(':').pop();
 function emit(text){if(skipDepth||!text)return;length+=text.length;if(length>max)throw new ResponseSizeError('Atom metadata',max);parts.push(text)}
 function drain(final=false){while(buf.length){
  if(special){let i=buf.indexOf(special);if(i<0){if(final)throw invalid();let cut=Math.max(0,buf.length-special.length+1);emit(buf.slice(0,cut));buf=buf.slice(cut);return}let end=i+special.length;emit(buf.slice(0,end));buf=buf.slice(end);special='';continue}
  if(buf[0]!=='<'){let i=buf.indexOf('<');if(i<0)i=buf.length;emit(buf.slice(0,i));buf=buf.slice(i);continue}
  const markers=[['<!--','-->'],['<![CDATA[',']]>'],['<?','?>']];let marker=markers.find(([start])=>buf.startsWith(start));if(marker){emit(marker[0]);buf=buf.slice(marker[0].length);special=marker[1];continue}
  if(!final&&markers.some(([start])=>start.startsWith(buf)))return;
  if(buf.startsWith('<!'))throw invalid(); // no DTD/entity declarations
  let quote='',i=1;for(;i<buf.length;i++){let ch=buf[i];if(quote){if(ch===quote)quote=''}else if(ch==='"'||ch==="'")quote=ch;else if(ch==='>')break}
  if(i>=buf.length){if(final||buf.length>65536)throw invalid();return}if(i>65536)throw invalid();
  let token=buf.slice(0,i+1);buf=buf.slice(i+1);let m=/^<(\/?)([A-Za-z_][\w.:-]*)(?=[\s/>])/.exec(token);if(!m)throw invalid();let [,closing,name]=m;
  if(closing){if(stack.at(-1)!==name||!/^<\/[\w.:-]+\s*>$/.test(token))throw invalid();if(skipDepth===stack.length)skipDepth=0;else emit(token);stack.pop();continue}
  let empty=/\/\s*>$/.test(token),discard=!skipDepth&&stack.length===2&&local(stack[0])==='feed'&&local(stack[1])==='entry'&&['content','summary'].includes(local(name));
  if(discard){if(!empty)skipDepth=stack.length+1}else emit(token);
  if(!empty){stack.push(name);if(stack.length>256)throw invalid()}
 }}
 try{while(true){let {done,value}=await reader.read();if(done)break;for(let i=0;i<value.byteLength;i+=65536){buf+=decoder.decode(value.subarray(i,i+65536),{stream:true});drain()}}buf+=decoder.decode();drain(true);if(stack.length||special||skipDepth)throw invalid();let data=encoder.encode(parts.join(''));if(data.byteLength>max)throw new ResponseSizeError('Atom metadata',max);return data.buffer}catch(e){try{await reader.cancel()}catch{}throw e}finally{reader.releaseLock()}
}
async function searchBody(r,u,max){
 let stream=r.body.pipeThrough(limitStream(SEARCH_TRANSFER_MAX,'Search response'));
 let head=await peekStream(stream,2);stream=head.stream;
 if(head.prefix[0]===31&&head.prefix[1]===139)stream=stream.pipeThrough(new DecompressionStream('gzip')).pipeThrough(limitStream(SEARCH_TRANSFER_MAX,'Decompressed search response'));
 head=await peekStream(stream,65536);stream=head.stream;
 try{let prefix=new TextDecoder().decode(head.prefix),html=/text\/html|application\/xhtml\+xml/i.test(r.headers.get('content-type')||'')||/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[^]*?-->\s*)*(?:<!doctype html|<html\b|<head\b|<body\b)/i.test(prefix);if(html&&challengeHTML(prefix))throw new LoreVerificationError(u.href,r.status);if(!r.ok)throw new LoreHTTPError(r.status);if(html)throw Error('Lore returned an unexpected HTML page instead of data (not a recognized Anubis challenge). Open the original lore page.');return await collectAtom(stream,max)}catch(e){if(!stream.locked)try{await stream.cancel()}catch{}throw e}
}
async function fetchData(u,{fresh,signal,kind,max}){let ctrl=new AbortController(),abort=()=>ctrl.abort(),timer=setTimeout(abort,kind==='thread'?120000:30000);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();try{let r=await fetch(u.href,{credentials:'same-origin',signal:ctrl.signal,cache:fresh?'reload':'default'});if(r.status===429){try{await r.body?.cancel()}catch{}throw new LoreHTTPError(r.status)}if(!r.body)throw new LoreHTTPError(r.status);if(kind==='search')return await searchBody(r,u,max);let data=await collect(r.body,max,kind==='thread'?'Thread download':'Search response'),b=new Uint8Array(data);if(b[0]===31&&b[1]===139)data=await collect(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')),max,kind==='thread'?'Decompressed thread':'Decompressed search response');let prefix=new TextDecoder().decode(data.slice(0,65536)),html=/text\/html|application\/xhtml\+xml/i.test(r.headers.get('content-type')||'')||/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[^]*?-->\s*)*(?:<!doctype html|<html\b|<head\b|<body\b)/i.test(prefix);if(html&&challengeHTML(prefix))throw new LoreVerificationError(u.href,r.status);if(!r.ok)throw new LoreHTTPError(r.status);if(html)throw Error('Lore returned an unexpected HTML page instead of data (not a recognized Anubis challenge). Open the original lore page.');return data}finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}}
async function get(url,{fresh=false,signal,kind='search',decode}={}){let u=new URL(url,BASE);if(u.origin!==BASE)throw Error('Invalid lore URL');if(signal?.aborted)throw new DOMException('Aborted','AbortError');let max=kind==='thread'?THREAD_MAX:SEARCH_MAX;let key=(kind==='search'?'atom-metadata-v017:':'validated-v015:')+u.href,cache=fresh?null:await readCache(key);if(signal?.aborted)throw new DOMException('Aborted','AbortError');if(cache&&cache.byteLength<=max){try{return decode(cache)}catch{/* discard logically invalid cache */}}let data;try{data=await fetchData(u,{fresh,signal,kind,max})}catch(e){if(e.name!=='LoreVerificationError'||!challengeHandler||signal?.aborted)throw e;let proceed=await challengeHandler(e,signal);if(signal?.aborted)throw new DOMException('Aborted','AbortError');if(!proceed)throw e;data=await fetchData(u,{fresh:true,signal,kind,max})}let result=decode(data);void writeCache(key,data);return result}
function searchURL(list,q,offset=0){if(!/^[\w.-]+$/.test(list))throw Error('Invalid mailing list');let u=new URL(`/${list}/`,BASE);u.searchParams.set('q',q);u.searchParams.set('x','A');if(offset)u.searchParams.set('o',offset);return u}
async function search(list,q,offset=0,opts={}){let u=searchURL(list,q,offset);return get(u,{...opts,decode:data=>C.atom(new TextDecoder().decode(data),u.href)})}
function msgURL(list,id,suffix=''){if(!C.validId(id)||!(/^[\w.-]+$/.test(list)))throw Error('Invalid message link');return `${BASE}/${list}/${encodeURIComponent(id)}/${suffix}`}
async function thread(hit,opts={}){let lists=[...new Set([hit.list||'all','all'])],err;for(let list of lists){try{return await get(msgURL(list,hit.id,'t.mbox.gz'),{...opts,kind:'thread',decode:data=>{let messages=C.parseMbox(data);if(!messages.some(m=>m.id===hit.id))throw Error('Thread missing requested message');return messages.map(m=>({...m,list}))}})}catch(e){if(opts.signal?.aborted||["ResponseSizeError","LoreVerificationError"].includes(e.name)||e.status===429||e.status===403)throw e;err=e}}throw err}
const quote=s=>'"'+String(s).replace(/["\\]/g,' ').replace(/\s+/g,' ').trim()+'"';
g.LoreAPI={search,thread,msgURL,quote,challengeHTML,verificationURL,setChallengeHandler};})(globalThis);
