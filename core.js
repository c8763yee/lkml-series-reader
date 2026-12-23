/* Pure parsing and reconstruction helpers; no DOM dependency. */
(function(g){'use strict';
const norm=s=>String(s||'').trim().replace(/\s+/g,' ').toLowerCase();
const mids=s=>[...String(s||'').matchAll(/<([^<>\s]+)>/g)].map(x=>x[1]);
const validId=s=>typeof s==='string' && s.length<=1000 && /^[^\s<>/?#]+@[^\s<>/?#]+$/.test(s);
const date=s=>Number.isFinite(Date.parse(s))?Date.parse(s):0;
const bytes=s=>{let b=new Uint8Array(s.length);for(let i=0;i<s.length;i++)b[i]=s.charCodeAt(i)&255;return b};
function decode(b,charset='utf-8'){try{return new TextDecoder(charset).decode(b)}catch{return new TextDecoder().decode(b)}}
function qp(s){return bytes(s.replace(/=\r?\n/g,'').replace(/=([0-9a-f]{2})/gi,(_,h)=>String.fromCharCode(parseInt(h,16))))}
function b64(s){return bytes(atob(s.replace(/\s/g,'')))}
function words(s){return String(s||'').replace(/(\?=)\s+(=\?)/g,'$1$2').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi,(all,cs,t,v)=>{try{return decode(t.toLowerCase()==='b'?b64(v):qp(v.replace(/_/g,' ')),cs)}catch{return all}})}
function subject(s){let rest=String(s||'').trim(),reply=false,tags=[];while(/^re\s*:/i.test(rest)){reply=true;rest=rest.replace(/^re\s*:\s*/i,'')}while(/^\[[^\]]+\]/.test(rest)){let m=rest.match(/^\[([^\]]+)\]\s*/);tags.push(m[1]);rest=rest.slice(m[0].length)}let p=tags.find(t=>/\bpatch\b/i.test(t)),v=p?.match(/\bv(\d+)\b/i),n=p?.match(/\b(\d+)\s*\/\s*(\d+)\b/);let index=n?+n[1]:1,total=n?+n[2]:1;if(total<1||total>10000||index>total)p=undefined;return {reply,patch:!!p,version:v?+v[1]:1,index,total,title:rest,tags,rfc:/\bRFC\b/i.test(tags.join(' ')),resend:/\bRESEND\b/i.test(tags.join(' '))}}
// Keep mbox and MIME bodies as byte views; decode only headers and supported text parts.
const asBytes = input => typeof input === 'string' ? bytes(input) :
    ArrayBuffer.isView(input) ? new Uint8Array(input.buffer,input.byteOffset,input.byteLength) : new Uint8Array(input);
const starts=(b,i,s)=>{if(i+s.length>b.length)return false;for(let j=0;j<s.length;j++)if(b[i+j]!==s.charCodeAt(j))return false;return true};
function* lines(b){for(let i=0;i<b.length;){let n=b.indexOf(10,i),next=n<0?b.length:n+1,end=n<0?b.length:n;if(end>i&&b[end-1]===13)end--;yield [i,end,next];i=next}}
function byteHeader(raw){let end=raw.length,start=raw.length;for(let [i,e,n] of lines(raw)){if(i===e){end=i;start=n;break}}let h=Object.create(null);for(let l of decode(raw.subarray(0,end)).replace(/\r\n/g,'\n').replace(/\n[ \t]+/g,' ').split('\n')){let m=l.match(/^([^:]+):\s*(.*)$/);if(m){let k=m[1].toLowerCase();h[k]=h[k]?h[k]+' '+m[2]:m[2]}}return {h,body:raw.subarray(start)}}
function unescapeMboxrd(b){let skips=[];for(let [i,e] of lines(b)){if(b[i]!==62)continue;let j=i+1;while(j<e&&b[j]===62)j++;if(starts(b,j,'From '))skips.push(i)}if(!skips.length)return b;let out=new Uint8Array(b.length-skips.length),p=0,k=0;for(let i of skips){out.set(b.subarray(p,i),k);k+=i-p;p=i+1}out.set(b.subarray(p),k);return out}
function qpBytes(b){let out=new Uint8Array(b.length),k=0;const hex=c=>c>=48&&c<=57?c-48:c>=65&&c<=70?c-55:c>=97&&c<=102?c-87:-1;for(let i=0;i<b.length;i++){let c=b[i];if(c===61){if(b[i+1]===10){i++;continue}if(b[i+1]===13&&b[i+2]===10){i+=2;continue}let a=hex(b[i+1]),d=hex(b[i+2]);if(a>=0&&d>=0){out[k++]=a*16+d;i+=2;continue}}out[k++]=c}return out.subarray(0,k)}
function mimeBytes(h,body,depth=0){if(depth>12)return '';let ct=h['content-type']||'text/plain',type=ct.split(';')[0].trim().toLowerCase(),enc=norm(h['content-transfer-encoding']),cs=ct.match(/charset\s*=\s*(?:"([^"]+)"|([^;\s]+))/i),charset=cs?.[1]||cs?.[2]||'utf-8';
 if(type.startsWith('multipart/')){let b=ct.match(/boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i);if(!b)return '';let key='--'+(b[1]||b[2]),texts=[],start=-1;for(let [i,e,n] of lines(body)){if(!starts(body,i,key))continue;let end=e;while(end>i&&(body[end-1]===32||body[end-1]===9))end--;let close=end-i===key.length+2&&starts(body,i+key.length,'--');if(!close&&end-i!==key.length)continue;if(start>=0){let stop=i;if(stop>start&&body[stop-1]===10){stop--;if(stop>start&&body[stop-1]===13)stop--}let p=byteHeader(body.subarray(start,stop)),text=mimeBytes(p.h,p.body,depth+1);if(text){texts.push(text);if(type==='multipart/alternative')return text}}start=close?-1:n}return texts.join('\n\n')}
 if(!['text/plain','text/x-patch','text/x-diff','application/x-patch','application/x-diff'].includes(type))return '';try{return decode(enc==='base64'?b64(decode(body)):enc==='quoted-printable'?qpBytes(body):body,charset)}catch{return decode(body,charset)}}
function parseMailBytes(raw,mboxrd=false){let {h,body}=byteHeader(raw),id=mids(h['message-id'])[0];if(!validId(id))return null;let from=words(h.from||''),sub=words(h.subject||''),email=(from.match(/<([^<>]+)>/)?.[1]||from.match(/[^\s<>]+@[^\s<>]+/)?.[0]||'').toLowerCase();let text=mimeBytes(h,mboxrd?unescapeMboxrd(body):body).replace(/\r\n/g,'\n'),parsed=subject(sub);return {id,subject:sub,from,email,date:date(h.date),parent:mids(h['in-reply-to']).at(-1)||null,refs:mids(h.references),body:text,parsed,changeId:(!parsed.reply&&text.match(/^\s*change-id:\s*([\w.-]+)\s*$/im)?.[1])||null}}
function parseMail(raw){return parseMailBytes(asBytes(raw))}
function parseMbox(input){let b=asBytes(input),start=-1,result=[];function add(part){let m=parseMailBytes(part,true);if(m)result.push(m)}for(let [i,e,n] of lines(b)){if(starts(b,i,'From ')&&/^From \S+ (?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) .+$/.test(decode(b.subarray(i,e)))){if(start>=0)add(b.subarray(start,i));start=n}}if(start>=0)add(b.subarray(start));else{if(!/^[\w-]+:/.test(decode(b.subarray(0,Math.min(b.length,1024)))))throw Error('Not an mbox response');add(b)}if(!result.length)throw Error('No valid Message-ID in mbox');return result}
function parseLink(href,base='https://lore.kernel.org/all/'){try{let u=new URL(href,base);if(u.origin!=='https://lore.kernel.org')return null;let a=u.pathname.split('/').filter(Boolean);if(a.length<2||!(/^[\w.-]+$/.test(a[0])))return null;let id=decodeURIComponent(a[1]);if(!validId(id))return null;return {id,list:a[0]==='r'?'all':a[0]}}catch{return null}}
// Streaming public-inbox Atom reader. Mail bodies (entry content/summary) are
// skipped without being retained, so a page's size is bounded only by the
// transport caps in api.js. Validates element nesting, entities and the root.
const ENTITY={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"},FIELD_MAX=16384,TAG_MAX=65536,DEPTH_MAX=256;
function atomError(){return Error('Lore did not return a valid Atom feed')}
function xmlText(s){if(s.indexOf('&')<0)return s;return s.replace(/&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|([A-Za-z][\w.-]{0,15}));|&/g,(all,hex,dec,name)=>{if(name!==undefined){if(!(name in ENTITY))throw atomError();return ENTITY[name]}if(hex===undefined&&dec===undefined)throw atomError();let c=hex!==undefined?parseInt(hex,16):Number(dec);if(!(c===9||c===10||c===13||c>=0x20&&c<=0xd7ff||c>=0xe000&&c<=0xfffd||c>=0x10000&&c<=0x10ffff))throw atomError();return String.fromCodePoint(c)})}
function xmlAttrs(token){let out=Object.create(null),re=/([^\s=\/<>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,m;while((m=re.exec(token))){let v=m[2]??m[3];if(v.includes('<'))throw atomError();out[m[1].split(':').pop()]=xmlText(v.replace(/[\t\n]/g,' '))}return out}
function atomStream(base,{maxEntries=10000}={}){
 const stack=[],hits=[];let buf='',cr=false,special='',skip=0,entries=0,entry=null,field=null,next,rootSeen=false,rootClosed=false;
 const local=n=>n.split(':').pop();
 function text(raw){if(!field||skip)return;if(field.text.length<FIELD_MAX)field.text=(field.text+raw).slice(0,FIELD_MAX)}
 function open(name,token,empty){let depth=stack.length,n=local(name);
  if(skip){if(!empty)stack.push(name);return}
  if(!depth){if(rootSeen||n!=='feed')throw atomError();rootSeen=true}
  else if(depth===1){if(n==='entry'){if(++entries>maxEntries)throw Object.assign(Error(`Atom search page exceeds ${maxEntries} entries. Narrow the search query or open the original lore search page.`),{name:'ResponseSizeError'});entry={links:[],author:0}}else if(n==='link'&&next===undefined){let a=xmlAttrs(token);if(a.rel==='next'&&a.href!==undefined)next=a.href}}
  else if(entry&&depth===2){if(n==='content'||n==='summary'){if(!empty)skip=depth+1}else if(n==='link'){let a=xmlAttrs(token);if(a.href!==undefined)entry.links.push(a.href)}else if(n==='author')entry.author++;else if(['title','updated','published'].includes(n)&&!(n in entry)&&!field)field={key:n,depth:depth+1,text:''}}
  else if(entry&&depth===3&&entry.author===1&&local(stack[2])==='author'&&(n==='name'||n==='email')&&!(n in entry)&&!field)field={key:n,depth:depth+1,text:''};
  if(empty){if(field&&field.depth===depth+1){entry[field.key]='';field=null}if(!depth)rootClosed=true;return}
  stack.push(name);if(stack.length>DEPTH_MAX)throw atomError()}
 function close(name,token){
  // public-inbox emits its feed header with the first entry, so a page past the
  // last result is a bare </feed>. Accept that, and only that, as an empty feed.
  if(!stack.length&&!rootSeen&&local(name)==='feed'&&/^<\/[\w.:-]+\s*>$/.test(token)){rootSeen=rootClosed=true;return}
  if(stack.at(-1)!==name||!/^<\/[\w.:-]+\s*>$/.test(token))throw atomError();let depth=stack.length;stack.pop();
  if(skip){if(depth===skip)skip=0;return}
  if(field&&field.depth===depth){entry[field.key]=field.text;field=null}
  if(depth===2&&entry){let link=entry.links.map(h=>parseLink(h,base)).find(Boolean);if(link)hits.push({...link,subject:entry.title||link.id,from:entry.name||'',email:entry.email||'',date:date(entry.updated||entry.published)});entry=null}
  if(depth===1)rootClosed=true}
 function drain(final){let pos=0,n=buf.length;
  while(pos<n){
   if(special){let i=buf.indexOf(special,pos);if(i<0){if(final)throw atomError();let cut=Math.max(pos,n-special.length+1);if(special===']]>')text(buf.slice(pos,cut));pos=cut;break}if(special===']]>')text(buf.slice(pos,i));pos=i+special.length;special='';continue}
   if(buf.charCodeAt(pos)!==60){let i=buf.indexOf('<',pos),end=i<0?n:i;if(i<0&&!final){let amp=buf.lastIndexOf('&',n-1);if(amp>=pos&&buf.indexOf(';',amp)<0&&n-amp<=12)end=amp}let raw=buf.slice(pos,end);if(!stack.length&&raw.trim())throw atomError();if(field&&!skip)text(xmlText(raw));pos=end;if(i<0)break;continue}
   if(buf.startsWith('<!--',pos)){special='-->';pos+=4;continue}
   if(buf.startsWith('<![CDATA[',pos)){if(!stack.length)throw atomError();special=']]>';pos+=9;continue}
   if(buf.startsWith('<?',pos)){special='?>';pos+=2;continue}
   if(!final&&n-pos<9&&['<!--','<![CDATA[','<?'].some(m=>m.startsWith(buf.slice(pos))))break;
   if(buf.startsWith('<!',pos))throw atomError(); // no DTD or entity declarations
   let quote=0,i=pos+1;for(;i<n;i++){let c=buf.charCodeAt(i);if(quote){if(c===quote)quote=0}else if(c===34||c===39)quote=c;else if(c===62)break}
   if(i>=n){if(final||n-pos>TAG_MAX)throw atomError();break}if(i-pos>TAG_MAX)throw atomError();
   let token=buf.slice(pos,i+1),m=/^<(\/?)([A-Za-z_][\w.:-]*)(?=[\s/>])/.exec(token);if(!m)throw atomError();pos=i+1;
   if(!m[1]&&rootClosed)throw atomError();
   if(m[1])close(m[2],token);else open(m[2],token,/\/\s*>$/.test(token))}
  buf=pos>=n?'':buf.slice(pos)}
 return {push(chunk){if(!chunk)return;if(cr)chunk='\r'+chunk;cr=chunk.endsWith('\r');if(cr)chunk=chunk.slice(0,-1);buf+=chunk.replace(/\r\n?/g,'\n');drain(false)},
  end(){if(cr){buf+='\n';cr=false}drain(true);if(!rootSeen||!rootClosed||stack.length||special||skip)throw atomError();if(entries&&!hits.length)throw Error('Atom entries have no recognized lore message links');return {hits,next:next??null,entryCount:entries}}};
}
function atom(xml,base){let p=atomStream(base);p.push(String(xml));return p.end()}
function batch(m){let p=m.parsed,id=m.id.split('@')[0],domain=m.id.split('@')[1];let a=id.match(/^(\d{8,14}\.\d+)-(\d+)-(.+)$/);if(a && (+a[2]===p.index||+a[2]===p.index+1))return `${a[1]}-${a[3]}@${domain}:${+a[2]-p.index}`;let b=id.match(/^(.*-v\d+)-(\d+)-([a-f0-9]{6,})$/i);if(b&&+b[2]===p.index)return `${b[1]}-${b[3]}@${domain}`;return null}
// Explicit terminology aliases; do not remove subsystem prefixes or arbitrary words.
function canonicalTitle(s){return norm(s).replace(/\b(?:multi[\s-]*gen(?:erational|eration)?\s+lru|mglru)\b/g,'multi-gen lru').replace(/[^a-z0-9]+/g,' ').trim()}
function seriesTitle(s){return canonicalTitle(s).replace(/\s+(?:framework|patchset|series)$/,'')}
function titleTerms(s){return new Set(canonicalTitle(s).split(' ').filter(x=>x.length>=3&&!['the','and','for','with','framework','patchset','series','add','fix','update','support','multi','gen'].includes(x)))}
function overlap(a,b){let common=[...a].filter(x=>b.has(x)).length;return {common,jaccard:a.size+b.size-common?common/(a.size+b.size-common):0}}
function patchTitles(r){return new Set(r.patches.filter(m=>m.parsed.index>0).map(m=>canonicalTitle(m.parsed.title)))}
// Only look at author text before the diff; references in a code hunk or quote aren't history.
function historyText(m){let ls=(m.body||'').split('\n').slice(0,12000),end=ls.findIndex(x=>/^diff --git |^@@ /.test(x));return (end<0?ls:ls.slice(0,end)).map(l=>/^\s*>/.test(l)?'':l)}
const oldContext=/\b(?:previous|prior|older|earlier|last)\s+(?:versions?|revisions?|series|postings?|patchsets?)\b|\b(?:changes?\s+(?:since|from|in)|(?:link|links)\s+to|diff\s+(?:against|from)|(?:discussion|discussions)\s+(?:on|of)|highlights\s+from|what['’]s new\s+in)\b/i;
function versionsIn(l){return [...l.replace(/https?:\/\/[^\s<>]+|<[^<>\s]+@[^<>\s]+>/g,'').matchAll(/\bv(\d+)(?![\w.]|[-]rc\d)/gi)].map(x=>+x[1])}
const historyMemo=new WeakMap();
function history(m){let c=historyMemo.get(m);if(c&&c.body===m.body&&c.id===m.id)return c.result;let result=historyUncached(m);historyMemo.set(m,{body:m.body,id:m.id,result});return result}
function historyUncached(m){let lines=historyText(m),mentions=[],links=[],footnotes=new Map(),pending=[];let heading=null;
 for(let [i,l] of lines.entries()){let t=l.trim(),v=versionsIn(t),label=t.match(/^(?:[-*]\s*)?v(\d+)\s*[:–-]/i),context=oldContext.test(t)||!!label;let isHeading=!!lines[i+1]?.match(/^\s*[=~-]{3,}\s*$/)||/^[#]{1,6}\s/.test(t)||/^[^:]{1,80}:$/.test(t);
 if(isHeading)heading=context?{versions:v,line:i}:null;
 if((context||/\b(?:in|since|from|between|than|on)\s+v\d+\b/i.test(t))&&v.length)mentions.push({versions:v,kind:'version text',line:i+1});else if(context&&!v.length)mentions.push({versions:[],kind:'relative version text',line:i+1});
 const historical= context || (heading&&i-heading.line<=12) || (i>0&&oldContext.test(lines[i-1])&&/^\s*(?:[-*]\s*)?(?:https?:|<)/.test(l));
 const relative=/\b(?:previous|prior|older|earlier|last)\s+(?:versions?|revisions?|series|postings?|patchsets?)\b/i;const vs=v.length?v:relative.test(t)||relative.test(lines[i-1]||'')?[]:heading?.versions||versionsIn(lines[i-1]||'');
 const refs=[];for(let x of t.matchAll(/https?:\/\/[^\s<>\])]+/g)){let link=historyURL(x[0].replace(/[.,;]+$/,''));if(link)refs.push(link)}
 if(historical)for(let x of t.matchAll(/<([^<>\s]+@[^<>\s]+)>/g))if(validId(x[1])&&!refs.some(y=>y.id===x[1]))refs.push({id:x[1],list:'all',format:'message-id'});
 const foot=t.match(/^\[(\d+)\]\s*https?:/);if(foot)footnotes.set(foot[1],refs);
 if(historical&&!foot){for(let x of refs)links.push({...x,versions:vs,kind:'history-context',line:i+1});for(let x of t.matchAll(/\[(\d+)\]/g))pending.push({key:x[1],versions:vs,line:i+1})}
 }
 for(let x of pending)for(let ref of footnotes.get(x.key)||[])links.push({...ref,versions:x.versions,kind:'history-footnote',line:x.line});
 return {mentions,links:links.filter((x,i)=>x.id!==m.id&&links.findIndex(y=>y.id===x.id&&String(y.versions)===String(x.versions))===i)}
}
function historyURL(raw){try{let u=new URL(raw),a=u.pathname.split('/').filter(Boolean).map(decodeURIComponent),id;if(u.hostname==='lore.kernel.org'&&u.protocol==='https:'){let l=parseLink(raw);return l&&{...l,format:'lore'}}if(['patch.msgid.link','msgid.link'].includes(u.hostname))id=a[0];else if(u.hostname==='patchwork.kernel.org'){let i=a.findIndex(x=>x==='cover'||x==='patch');if(i>=0)id=a[i+1]}if(validId(id))return {id,list:'all',format:u.hostname};return null}catch{return null}}
function revisionLinks(m){return history(m).links}
const termsMemo=new WeakMap();function terms(r){let c=termsMemo.get(r);if(!c||c.n!==r.patches.length||c.title!==r.title){c={n:r.patches.length,title:r.title,terms:titleTerms(r.title),patches:patchTitles(r),series:seriesTitle(r.title)};termsMemo.set(r,c)}return c}
function renameEvidence(a,b){let ta=terms(a),tb=terms(b),title=overlap(ta.terms,tb.terms),p=overlap(ta.patches,tb.patches),alias=ta.series===tb.series,adjacent=Math.abs(a.version-b.version)===1,older=a.version<b.version?a:b,newer=older===a?b:a,chronological=older.date>0&&newer.date>=older.date&&newer.date-older.date<=366*86400000,complete=a.received===a.total&&b.received===b.total,compatible=!!a.email&&a.email===b.email&&a.version!==b.version&&(!a.changeId||!b.changeId||a.changeId===b.changeId);return {title:title.jaccard,patch:p.jaccard,common:p.common,alias,adjacent,chronological,complete,compatible,auto:compatible&&adjacent&&chronological&&complete&&!!a.cover&&!!b.cover&&p.common>=3&&p.jaccard>=0.5&&(alias||title.jaccard>=0.6)}}
function discoveryTerms(r){let terms=[...titleTerms(r.title)].sort((a,b)=>b.length-a.length).slice(0,3);if(/\b(?:multi[\s-]*gen(?:erational|eration)?\s+lru|mglru)\b/i.test(r.title))return ['LRU','MGLRU'];return terms}
function build(messages, hitIds=new Set(), manual=[]){let map=new Map(messages.map(m=>[m.id,m])),parents=new Map(),children=new Map();for(let m of map.values()){let p=[m.parent,...[...m.refs].reverse()].find(x=>x!==m.id&&map.has(x));if(p){parents.set(m.id,p);if(!children.has(p))children.set(p,[]);children.get(p).push(m)}}for(let c of children.values())c.sort((a,b)=>a.date-b.date||a.id.localeCompare(b.id));const ancestors=m=>{let a=[],seen=new Set([m.id]),x=parents.get(m.id);while(x&&!seen.has(x)){seen.add(x);a.push(map.get(x));x=parents.get(x)}return a};let patches=[...map.values()].filter(m=>m.parsed.patch&&!m.parsed.reply),covers=patches.filter(m=>m.parsed.index===0),batches=new Map(),revs=new Map(),owner=new Map();
 for(let m of covers){let b=batch(m);if(b)batches.set(`${m.email}|${m.parsed.version}|${m.parsed.total}|${b}`,m.id)}
 function add(key,m){let p=m.parsed;if(!revs.has(key))revs.set(key,{id:key,version:p.version,total:p.total,patches:[],messages:[],hits:[],evidence:[],cover:null,anchor:null});let r=revs.get(key);r.patches.push(m);owner.set(m.id,key);if(p.index===0)r.cover=m}
 for(let m of patches){let p=m.parsed,b=batch(m),bk=b&&`${m.email}|${p.version}|${p.total}|${b}`,anc=ancestors(m),c=anc.find(a=>a.parsed.patch&&!a.parsed.reply&&a.parsed.index===0&&a.parsed.version===p.version&&a.parsed.total===p.total&&a.email===m.email);let chain=anc.filter(a=>a.parsed.patch&&!a.parsed.reply&&a.parsed.index>0&&a.parsed.version===p.version&&a.parsed.total===p.total&&a.email===m.email&&a.parsed.index!==p.index).at(-1);let chainBatch=chain&&batch(chain),chainKey=chainBatch&&`${m.email}|${p.version}|${p.total}|${chainBatch}`;let key=p.index===0?m.id:c?.id||(bk&&batches.get(bk))||(chainKey&&batches.get(chainKey))||(bk&&'batch:'+bk)||(chainKey&&'batch:'+chainKey)||chain?.id||m.id;add(key,m)}
 // Unthreaded cover-less git-send-email chain: group only if an explicit batch key or a same-version patch ancestor exists.
 for(let m of patches){let k=owner.get(m.id),r=revs.get(k);if(r?.patches.length!==1||m.parsed.index===0||r.cover)continue;let a=ancestors(m).find(x=>owner.has(x.id)&&x.parsed.index>0&&x.parsed.version===m.parsed.version&&x.parsed.total===m.parsed.total&&x.email===m.email&&x.parsed.index!==m.parsed.index);let target=a&&revs.get(owner.get(a.id));if(target&&target.id!==k&&!target.patches.some(x=>x.parsed.index===m.parsed.index)){target.patches.push(m);owner.set(m.id,target.id);revs.delete(k)}}
 for(let m of map.values()){let k=owner.get(m.id)||ancestors(m).map(a=>owner.get(a.id)).find(Boolean);if(!k){let a=ancestors(m).at(-1)||m;k='mail:'+a.id;if(!revs.has(k))revs.set(k,{id:k,version:null,total:0,patches:[a],messages:[],hits:[],cover:null,anchor:a,evidence:[]})}let r=revs.get(k);r.messages.push(m);if(hitIds.has(m.id))r.hits.push(m.id);owner.set(m.id,k)}
 let rs=[...revs.values()];for(let r of rs){r.patches.sort((a,b)=>a.parsed.index-b.parsed.index||a.date-b.date);r.anchor=r.cover||r.anchor||r.patches[0];r.title=r.anchor.parsed.title||r.anchor.subject;r.email=r.anchor.email;r.date=r.anchor.date;r.changeId=r.cover?.changeId||r.patches.find(x=>x.changeId)?.changeId||null;r.history=r.patches.flatMap(m=>history(m).mentions.map(h=>({...h,messageId:m.id})));r.links=r.patches.flatMap(m=>revisionLinks(m).map(l=>({...l,sourceId:m.id})));r.received=new Set(r.patches.filter(x=>x.parsed.index>0).map(x=>x.parsed.index)).size;r.evidence.push(r.cover?'Cover letter / reply headers':r.id.startsWith('batch:')?'Send batch Message-ID':'Message / reply headers')}
 let groups=rs.map(r=>({id:r.id,revisions:[r],evidence:[]})),groupMap=new Map(groups.map(g=>[g.revisions[0],g]));function groupOf(r){return groupMap.get(r)}function join(a,b,reason,weak=false){let x=groupOf(a),y=groupOf(b);if(x===y)return;if(weak){let versions=new Set(x.revisions.map(r=>r.version));if(y.revisions.some(r=>versions.has(r.version)))return;let ids=new Set([...x.revisions,...y.revisions].map(r=>r.changeId).filter(Boolean));if(ids.size>1)return}for(let r of y.revisions)groupMap.set(r,x);x.revisions.push(...y.revisions);x.evidence.push(...y.evidence,reason);groups=groups.filter(s=>s!==y)}
 function verifiedLink(a,b){return a.email&&a.email===b.email&&b.version<a.version&&(!a.date||!b.date||b.date<=a.date)&&a.links.some(l=>l.versions.includes(b.version)&&b.patches.some(p=>p.id===l.id))}
 for(let i=0;i<rs.length;i++)for(let j=i+1;j<rs.length;j++){let a=rs[i],b=rs[j];if(a.version==null||b.version==null)continue;if(a.changeId&&a.changeId===b.changeId)join(a,b,'Matching Change-Id');else if(a.version!==b.version&&(!a.changeId||!b.changeId||a.changeId===b.changeId)&&(verifiedLink(a,b)||verifiedLink(b,a)))join(a,b,'Explicit revision link',true);else if(manual.some(([x,y])=>(a.anchor.id===x&&b.anchor.id===y)||(a.anchor.id===y&&b.anchor.id===x)))join(a,b,'User-confirmed relation')}
 let titleKey=r=>`${r.version}|${r.email}|${norm(r.title)}`,titleCount=new Map();for(let r of rs)titleCount.set(titleKey(r),(titleCount.get(titleKey(r))||0)+1);
 for(let i=0;i<rs.length;i++)for(let j=i+1;j<rs.length;j++){let a=rs[i],b=rs[j];if(a.version==null||b.version==null||!a.email||a.email!==b.email||norm(a.title)!==norm(b.title)||a.version===b.version)continue;let unambiguous=titleCount.get(titleKey(a))===1&&titleCount.get(titleKey(b))===1;if(unambiguous)join(a,b,'Inferred: author + normalized subject',true)}
 // Renames: require complete adjacent versions and reciprocal uniqueness. Scores are evidence, not probabilities.
 let edges=[];for(let i=0;i<rs.length;i++)for(let j=i+1;j<rs.length;j++){let a=rs[i],b=rs[j];if(a.version==null||b.version==null||norm(a.title)===norm(b.title))continue;let e=renameEvidence(a,b);if(e.compatible&&(e.alias||e.title>=0.3||e.common>=2))edges.push({a,b,...e})}
 for(let e of edges.filter(e=>e.auto)){let {a,b}=e;let rivals=(x,y)=>edges.filter(f=>f.auto&&(f.a===x&&f.b.version===y.version||f.b===x&&f.a.version===y.version));if(rivals(a,b).length===1&&rivals(b,a).length===1)join(a,b,`Inferred rename: v${a.version} ↔ v${b.version}; ${e.common} shared patch titles; J=${e.patch.toFixed(3)}`,true)}
 for(let g of groups){g.renameCandidates=edges.filter(e=>groupOf(e.a)!==groupOf(e.b)&&(groupOf(e.a)===g||groupOf(e.b)===g)).map(e=>({id:(groupOf(e.a)===g?e.b:e.a).anchor.id,patch:e.patch,title:e.title,common:e.common,alias:e.alias}));}
 for(let s of groups){s.revisions.sort((a,b)=>(b.version??0)-(a.version??0)||b.date-a.date||a.id.localeCompare(b.id));s.id=s.revisions[0].id;s.title=s.revisions[0].title;s.hits=s.revisions.flatMap(r=>r.hits);s.evidence=[...new Set(s.evidence)]}groups.sort((a,b)=>b.revisions[0].date-a.revisions[0].date);return {groups,map,children,owner,parents}}
function compare(a,b){let left=a.patches.filter(p=>p.parsed.index>0),right=b.patches.filter(p=>p.parsed.index>0),out=[],used=new Set();for(let p of left){let q=right.find(x=>!used.has(x.id)&&norm(x.parsed.title)===norm(p.parsed.title));if(q){used.add(q.id);out.push({kind:p.body===q.body?'same':'modified',a:p,b:q})}else out.push({kind:'removed',a:p})}for(let q of right)if(!used.has(q.id))out.push({kind:'added',b:q});return out}
// Title-term Jaccard similarity, as used by the rename heuristics.
function titleOverlap(a,b){return overlap(titleTerms(a),titleTerms(b)).jaccard}
const api={norm,validId,subject,parseMbox,parseMail,parseLink,atom,atomStream,titleOverlap,batch,revisionLinks,history,canonicalTitle,seriesTitle,renameEvidence,discoveryTerms,build,compare};g.LoreCore=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
