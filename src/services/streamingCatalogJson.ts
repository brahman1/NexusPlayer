import { translate } from '../i18n';

export const XTREAM_CATALOG_MAX_BYTES=128*1024*1024;
/** Parse object arrays incrementally: never retain a second full JSON document. */
export async function readCatalogJson(response:Response,maxBytes=XTREAM_CATALOG_MAX_BYTES,onProgress:()=>void=()=>{}):Promise<unknown[]> {
  const tooLarge=()=>new Error(translate('Ce catalogue Xtream dépasse la limite de 128 Mo. Le catalogue existant est conservé.','This Xtream catalog exceeds the 128 MB limit. The existing catalog is preserved.'));
  const invalid=()=>new Error(translate('Catalogue Xtream incomplet ou invalide. Le catalogue existant est conservé.','Incomplete or invalid Xtream catalog. The existing catalog is preserved.'));
  if(Number(response.headers.get('content-length')??0)>maxBytes)throw tooLarge();
  const reader=response.body?.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const result:unknown[]=[];
  let sliceStarted=Date.now();
  const yieldIfNeeded=async()=>{if(Date.now()-sliceStarted>=8){await new Promise<void>(resolve=>setTimeout(resolve,0));sliceStarted=Date.now();}};
  let bytes=0,state:'start'|'value'|'object'|'separator'|'end'='start',depth=0,quoted=false,escaped=false,token='',allowEnd=true;
  const consume=(text:string)=>{
    for(const char of text){
      if(state==='object'){
        token+=char;
        if(token.length>128*1024)throw invalid();
        if(quoted){if(escaped)escaped=false;else if(char==='\\')escaped=true;else if(char==='"')quoted=false;}
        else if(char==='"')quoted=true;
        else if(char==='{'||char==='[')depth++;
        else if(char==='}'||char===']')depth--;
        if(depth===0){const item:unknown=JSON.parse(token);if(!item||typeof item!=='object'||Array.isArray(item))throw invalid();result.push(item);if(result.length>250000)throw new Error(translate('Ce catalogue Xtream dépasse 250 000 entrées. Le catalogue existant est conservé.','This Xtream catalog exceeds 250,000 entries. The existing catalog is preserved.'));token='';state='separator';}
      }else if(/\s/.test(char))continue;
      else if(state==='start'){if(char!=='[')throw invalid();state='value';}
      else if(state==='value'){if(char===']'&&allowEnd){state='end';}else if(char==='{'){state='object';depth=1;token='{';}else throw invalid();}
      else if(state==='separator'){if(char===','){state='value';allowEnd=false;}else if(char===']')state='end';else throw invalid();}
      else throw invalid();
    }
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
