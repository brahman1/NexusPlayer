import { gzip } from 'pako';
import { decodeXmltvBytes, importXmltv } from '../services/epgService';
import { replaceEpg } from '../repositories/EpgRepository';

jest.mock('../repositories/EpgRepository', () => ({ replaceEpg: jest.fn() }));
afterEach(() => jest.restoreAllMocks());

it('decodes gzip and already decompressed UTF-8 without trusting the URL suffix', () => {
  const xml = '<tv>Émission météo العربية</tv>';
  expect(decodeXmltvBytes(gzip(xml))).toBe(xml);
  expect(decodeXmltvBytes(new TextEncoder().encode(xml))).toBe(xml);
});
it('bounds inflated output, not just the compressed download', () => {
  const bytes = gzip('x'.repeat(100_000));
  expect(bytes.length).toBeLessThan(1024);
  expect(() => decodeXmltvBytes(bytes, 1024)).toThrow(/taille maximale|maximum allowed/);
});
it('rejects damaged gzip', () => {
  expect(() => decodeXmltvBytes(new Uint8Array([0x1f, 0x8b, 0, 0, 0]))).toThrow(/invalide|invalid/);
});
it('keeps the previous guide on invalid remote content', async () => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>Error</html>'));
  await expect(importXmltv('source', 'https://example.test/epg.gz')).rejects.toThrow(/Aucun programme|No valid/);
  expect(replaceEpg).not.toHaveBeenCalled();
});
