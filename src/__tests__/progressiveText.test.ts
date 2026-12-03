import { decodePlaylistBytes, readResponseBytesProgressively, readResponseTextProgressively } from '../services/progressiveText';

describe('téléchargement texte progressif', () => {
  it('supports declared Windows-1252 and UTF-16 BOM split across chunks',async()=>{
    expect(decodePlaylistBytes(new Uint8Array([0x4d,0xe9,0x74,0xe9,0x6f]),'windows-1252')).toBe('Météo');
    const bytes=new Uint8Array([0xff,0xfe,0x54,0,0xe9,0,0x6c,0,0xe9,0]);
    const body=new ReadableStream<Uint8Array>({start(c){for(const byte of bytes)c.enqueue(new Uint8Array([byte]));c.close();}});
    await expect(readResponseTextProgressively(new Response(body),100,true)).resolves.toBe('Télé');
    expect(()=>decodePlaylistBytes(new Uint8Array([0xff]),'utf-8')).toThrow();
    expect(()=>decodePlaylistBytes(new Uint8Array([65]),'unsafe-charset')).toThrow(/Encodage|encoding/);
  });
  it('rejects an announced oversized binary body before consuming it', async () => {
    const response = new Response('small', { headers: { 'content-length': '9999' } });
    await expect(readResponseBytesProgressively(response, 8)).rejects.toThrow(/taille maximale/);
  });
  it('bounds binary streaming when content length is missing', async () => {
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(8)); controller.close(); } });
    await expect(readResponseBytesProgressively(new Response(body), 4)).rejects.toThrow(/taille maximale/);
  });
  it('recompose les caractères UTF-8 séparés entre plusieurs blocs', async () => {
    const bytes = new TextEncoder().encode('#EXTM3U\n#EXTINF:-1,Météo\nhttps://test/live');
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes.slice(0, 20)); controller.enqueue(bytes.slice(20)); controller.close(); } });
    await expect(readResponseTextProgressively(new Response(body), 1024)).resolves.toContain('Météo');
  });

  it('annule dès que la limite est dépassée', async () => {
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(8)); controller.close(); } });
    await expect(readResponseTextProgressively(new Response(body), 4)).rejects.toThrow('taille maximale');
  });
});
