import {pumpCatalogBytes,readCatalogJson,XTREAM_CATALOG_MAX_BYTES} from '../services/streamingCatalogJson';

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
it('reads the same entries as JSON.parse whatever the size of the pieces, escapes split between two included',async()=>{
  const rows=[{name:'A \\"quoted\\" {name}',plot:'back\\slash\\'},{name:'x',nested:{list:[1,{deep:'"]}'}],empty:{}}},{name:'Ünïcødé 📺',a:'\u00e9'}];
  const body=`﻿ [\n ${rows.map(row=>JSON.stringify(row)).join(' ,\r\n\t')} ]\n`;
  const bytes=new TextEncoder().encode(body);
  for(const size of [1,2,3,5,7,16,64,bytes.length]){
    const stream=new ReadableStream<Uint8Array>({start(c){for(let i=0;i<bytes.length;i+=size)c.enqueue(bytes.slice(i,i+size));c.close();}});
    expect(await readCatalogJson(new Response(stream))).toEqual(JSON.parse(body.slice(1)));
  }
});

test('pumpCatalogBytes hands the bytes over in pieces of 64 KB at most and keeps the size limit', async () => {
  const body = new Uint8Array(200 * 1024).map((_, index) => index % 251);
  const pieces: Uint8Array[] = [];
  await pumpCatalogBytes(new Response(body), (bytes) => { pieces.push(bytes.slice()); });
  expect(pieces.every((piece) => piece.length <= 64 * 1024)).toBe(true);
  expect(pieces.flatMap((piece) => [...piece])).toEqual([...body]);
  await expect(pumpCatalogBytes(new Response(body), () => undefined, 100 * 1024)).rejects.toThrow(/128 Mo|128 MB/);
});

test('pumpCatalogBytes waits for a reader working off the JavaScript thread, piece after piece and in order', async () => {
  const body = new Uint8Array(3 * 1024 * 1024 + 10).map((_, index) => index % 251);
  const pieces: Uint8Array[] = [];
  let reading = 0, overlapped = false;
  await pumpCatalogBytes(new Response(body), async (bytes) => {
    if (reading) overlapped = true;
    reading++;
    await new Promise((resolve) => setTimeout(resolve, 1));
    pieces.push(bytes.slice());
    reading--;
  }, undefined, undefined, undefined, 1024 * 1024);
  expect(overlapped).toBe(false);
  expect(pieces.every((piece) => piece.length <= 1024 * 1024)).toBe(true);
  expect(pieces.flatMap((piece) => [...piece])).toEqual([...body]);
});
