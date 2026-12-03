import {readCatalogJson,XTREAM_CATALOG_MAX_BYTES} from '../services/streamingCatalogJson';

it('imports a real JSON body above the former 25 MB limit without dropping records',async()=>{
  const rows=Array.from({length:512},(_,stream_id)=>({stream_id,name:`Film ${stream_id}`,plot:'x'.repeat(52*1024)}));
  const body=JSON.stringify(rows);expect(new TextEncoder().encode(body).length).toBeGreaterThan(25*1024*1024);
  const parsed=await readCatalogJson(new Response(body));expect(parsed).toHaveLength(512);expect(parsed[511]).toMatchObject({stream_id:511,name:'Film 511'});
},30000);
it('handles split UTF-8 characters, nested arrays and escaped braces/quotes',async()=>{
  const rows=[{name:'Télé العربية 😀',plot:'text \\" } [',nested:[{a:1}]}];const bytes=new TextEncoder().encode(JSON.stringify(rows));
  const stream=new ReadableStream<Uint8Array>({start(c){for(let i=0;i<bytes.length;i+=3)c.enqueue(bytes.slice(i,i+3));c.close();}});
  expect(await readCatalogJson(new Response(stream))).toEqual(rows);
});
it.each(['[{},]','[{}','{}','[{}]secret','[1]','[{"name":}]'])('rejects incomplete or invalid catalogs: %s',async body=>{
  await expect(readCatalogJson(new Response(body))).rejects.toThrow(/incomplet|invalide|invalid/i);
});
it('cancels streamed bodies crossing the safety limit even without Content-Length',async()=>{
  const cancel=jest.fn();const body=new ReadableStream<Uint8Array>({start(c){c.enqueue(new TextEncoder().encode('[{"name":"oversized"}]'));},cancel});
  await expect(readCatalogJson(new Response(body),8)).rejects.toThrow(/128/);expect(cancel).toHaveBeenCalled();
});
it('rejects excessive announced sizes before reading and bounds individual records',async()=>{
  await expect(readCatalogJson(new Response('[]',{headers:{'content-length':String(XTREAM_CATALOG_MAX_BYTES+1)}}))).rejects.toThrow(/128/);
  const oversizedRecord=new Response(JSON.stringify([{name:'x'.repeat(130*1024)}]));
  await expect(readCatalogJson(oversizedRecord)).rejects.toThrow(/invalide|invalid/);
});
