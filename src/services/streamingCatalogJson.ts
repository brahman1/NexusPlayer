import { translate } from '../i18n';

export const XTREAM_CATALOG_MAX_BYTES=128*1024*1024;
const MAX_ENTRY=128*1024, MAX_ENTRIES=250_000;
export const catalogTooLarge=()=>new Error(translate('Ce catalogue Xtream dépasse la limite de 128 Mo. Le catalogue existant est conservé.','This Xtream catalog exceeds the 128 MB limit. The existing catalog is preserved.'));
export const catalogInvalid=()=>new Error(translate('Catalogue Xtream incomplet ou invalide. Le catalogue existant est conservé.','Incomplete or invalid Xtream catalog. The existing catalog is preserved.'));
export const catalogTooManyEntries=()=>new Error(translate('Ce catalogue Xtream dépasse 250 000 entrées. Le catalogue existant est conservé.','This Xtream catalog exceeds 250,000 entries. The existing catalog is preserved.'));
const STRING_MARKS=/[\\"]/g, STRUCTURE_MARKS=/["{}[\]]/g;
/** Parse object arrays incrementally: never retain a second full JSON document. */
export async function readCatalogJson(response:Response,maxBytes=XTREAM_CATALOG_MAX_BYTES,onProgress:()=>void=()=>{}):Promise<unknown[]> {
  const tooLarge=catalogTooLarge, invalid=catalogInvalid;
  if(Number(response.headers.get('content-length')??0)>maxBytes)throw tooLarge();
  const reader=response.body?.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const result:unknown[]=[];
  let sliceStarted=Date.now();
  const yieldIfNeeded=async()=>{if(Date.now()-sliceStarted>=8){await new Promise<void>(resolve=>setTimeout(resolve,0));sliceStarted=Date.now();}};
  type State='start'|'value'|'object'|'separator'|'end';
  let bytes=0,state:State='start',depth=0,quoted=false,allowEnd=true;
  // The unfinished entry at the end of the text read so far, and where its scan resumes (past an escape split
  // between two pieces of text).
  let carry='',resume=0;
  const space=(code:number)=>code===32||code===10||code===13||code===9||(code>127&&/\s/.test(String.fromCharCode(code)));
  // Inside an entry only quotes, escapes and brackets matter: the scan jumps from one to the next (a native
  // search) instead of copying the entry character by character. Complete entries are parsed together.
  const consume=(text:string)=>{
    const value=carry+text;
    let itemStart=state==='object'?0:-1,batchStart=-1,batchEnd=-1,index=state==='object'?resume:0;
    while(index<value.length){
      if(state==='object'){
        const pattern=quoted?STRING_MARKS:STRUCTURE_MARKS;
        pattern.lastIndex=index;
        const found=pattern.exec(value);
        if(!found){index=value.length;break;}
        index=found.index;
        const code=value.charCodeAt(index);
        if(quoted){if(code===92){index+=2;continue;}quoted=false;}
        else if(code===34)quoted=true;
        else if(code===123||code===91)depth++;
        else depth--;
        index++;
        if(depth===0){if(batchStart<0)batchStart=itemStart;batchEnd=index;itemStart=-1;state='separator';}
        else if(index-itemStart>MAX_ENTRY)throw invalid();
        continue;
      }
      const code=value.charCodeAt(index++);
      if(space(code))continue;
      if(state==='start'){if(code!==91)throw invalid();state='value';}
      else if(state==='value'){if(code===93&&allowEnd)state='end';else if(code===123){state='object';depth=1;itemStart=index-1;}else throw invalid();}
      else if(state==='separator'){if(code===44){state='value';allowEnd=false;}else if(code===93)state='end';else throw invalid();}
      else throw invalid();
    }
    if(state==='object'&&value.length-itemStart>MAX_ENTRY)throw invalid();
    if(batchStart>=0)for(const item of JSON.parse(`[${value.slice(batchStart,batchEnd)}]`) as unknown[]){
      if(!item||typeof item!=='object'||Array.isArray(item))throw invalid();
      result.push(item);
    }
    if(result.length>MAX_ENTRIES)throw catalogTooManyEntries();
    carry=state==='object'?value.slice(itemStart):'';
    resume=state==='object'?index-itemStart:0;
  };
  try{
    if(reader){
      while(true){const chunk=await reader.read();if(chunk.done)break;onProgress();bytes+=chunk.value.byteLength;if(bytes>maxBytes)throw tooLarge();for(let offset=0;offset<chunk.value.length;offset+=64*1024){consume(decoder.decode(chunk.value.subarray(offset,offset+64*1024),{stream:true}));await yieldIfNeeded();}}
      consume(decoder.decode());
    }else{
      const body=new Uint8Array(await response.arrayBuffer());onProgress();if(body.byteLength>maxBytes)throw tooLarge();
      for(let offset=0;offset<body.length;offset+=64*1024){consume(decoder.decode(body.subarray(offset,offset+64*1024),{stream:true}));await yieldIfNeeded();}consume(decoder.decode());
    }
    if((state as string)!=='end')throw invalid();
    return result;
  }catch(error){if(reader)await reader.cancel().catch(()=>undefined);if(error instanceof SyntaxError||error instanceof TypeError)throw invalid();throw error;}
  finally{reader?.releaseLock();}
}

/**
 * The bytes of a catalog list as they arrive, 64 KB at a time, to `push` (Android: the Rust core reads them),
 * with the same size limit as `readCatalogJson`. Nothing of the list stays in JavaScript.
 */
/**
 * `push` may answer a promise (the Rust core reading off the JavaScript thread): each piece then waits for the previous
 * one, and `sliceBytes` can be larger since reading no longer holds the screens.
 */
export async function pumpCatalogBytes(response:Response,push:(bytes:Uint8Array)=>void|Promise<void>,maxBytes=XTREAM_CATALOG_MAX_BYTES,onProgress:()=>void=()=>{},tooLarge:()=>Error=catalogTooLarge,sliceBytes=64*1024):Promise<void> {
  if(Number(response.headers.get('content-length')??0)>maxBytes)throw tooLarge();
  const reader=response.body?.getReader();
  let bytes=0,sliceStarted=Date.now();
  const deliver=async(chunk:Uint8Array)=>{
    for(let offset=0;offset<chunk.length;offset+=sliceBytes){
      const pending=push(chunk.subarray(offset,offset+sliceBytes));
      if(pending)await pending;
      if(Date.now()-sliceStarted>=8){await new Promise<void>(resolve=>setTimeout(resolve,0));sliceStarted=Date.now();}
    }
  };
  try{
    if(reader){
      while(true){const chunk=await reader.read();if(chunk.done)break;onProgress();bytes+=chunk.value.byteLength;if(bytes>maxBytes)throw tooLarge();await deliver(chunk.value);}
    }else{
      const body=new Uint8Array(await response.arrayBuffer());onProgress();if(body.byteLength>maxBytes)throw tooLarge();await deliver(body);
    }
  }catch(error){if(reader)await reader.cancel().catch(()=>undefined);throw error;}
  finally{reader?.releaseLock();}
}
