import { liveCatalogSnapshot } from '../storage/liveCatalogSnapshot';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';

describe('the saved channel catalog', () => {
  it('is read back in its parts, only for the revision it was written for', async () => {
    await liveCatalogSnapshot.write('r1', ['{"streamCount":0}', '[1]', '[2]']);
    await expect(liveCatalogSnapshot.read('r1')).resolves.toEqual({ revision: 'r1', parts: ['{"streamCount":0}', '[1]', '[2]'] });
    await expect(liveCatalogSnapshot.read('r2')).resolves.toBeNull();
    await expect(liveCatalogSnapshot.read()).resolves.toMatchObject({ revision: 'r1' });
  });

  it('reads a catalog of many parts back in their order', async () => {
    const parts = ['{}', ...Array.from({ length: 10 }, (_, index) => `[${index}]`)];
    await liveCatalogSnapshot.write('r1', parts);
    await expect(liveCatalogSnapshot.read('r1')).resolves.toEqual({ revision: 'r1', parts });
  });

  it('keeps no leftover part from a larger catalog saved before', async () => {
    await liveCatalogSnapshot.write('r1', ['{}', '[1]', '[2]', '[3]']);
    await liveCatalogSnapshot.write('r2', ['{}', '[4]']);
    await expect(liveCatalogSnapshot.read('r2')).resolves.toEqual({ revision: 'r2', parts: ['{}', '[4]'] });
  });

  it('is forgotten with its revision when a source is removed', async () => {
    await liveCatalogSnapshot.write('r1', ['{}']);
    await liveCatalogSnapshot.forget();
    expect(liveCatalogSnapshot.revision()).toBeNull();
    await expect(liveCatalogSnapshot.read()).resolves.toBeNull();
  });

  it('never touches the revision of personal channel corrections', async () => {
    const before = liveCatalogPreferences.revision();
    await liveCatalogSnapshot.write('6:3:false:0|1:2:[3]', ['{}']);
    expect(liveCatalogPreferences.revision()).toBe(before);
  });
});

describe('the saved channel catalog, read part by part', () => {
  it('hands each part over in order, and nothing for another revision', async () => {
    await liveCatalogSnapshot.write('r1', ['{}', '[1]', '[2]']);
    const seen: string[] = [];
    await expect(liveCatalogSnapshot.readEach('r1', (part, index) => { seen.push(`${index}:${part}`); })).resolves.toBe(true);
    expect(seen).toEqual(['0:{}', '1:[1]', '2:[2]']);
    await expect(liveCatalogSnapshot.readEach('r2', () => { throw new Error('read'); })).resolves.toBe(false);
  });
});
