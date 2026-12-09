import { storeXtreamSectionFromCore } from '../repositories/XtreamImportRepository';
import { syncXtreamCatalogFromCore } from '../repositories/XtreamSyncRepository';

// The Android import of an Xtream section: the list goes to the Rust core as it downloads (here a stand-in
// that records what it is handed), and the core's refusals read as the JavaScript reader's.
const mockReaders: { args: unknown[]; bytes: number[]; destroyed: boolean; fail?: string }[] = [];
let mockFailWith: string | undefined;
let mockFailSection: string | undefined;

jest.mock('nexus-core', () => {
  return {
    XtreamError: { instanceOf: (error: unknown) => error instanceof Error && 'tag' in error },
    XtreamError_Tags: { Malformed: 'Malformed', InvalidEntry: 'InvalidEntry', TooManyEntries: 'TooManyEntries', RecordTooLarge: 'RecordTooLarge' },
    XtreamSectionReader: class {
      private readonly record: (typeof mockReaders)[number];
      constructor(...args: unknown[]) {
        this.record = { args, bytes: [], destroyed: false };
        mockReaders.push(this.record);
      }
      push(chunk: ArrayBuffer) { this.record.bytes.push(...new Uint8Array(chunk)); }
      // The core reads off the JavaScript thread: each piece is awaited.
      async pushAsync(chunk: ArrayBuffer) { for (const byte of new Uint8Array(chunk)) this.record.bytes.push(byte); }
      finish() {
        if (mockFailWith && (!mockFailSection || this.record.args[0] === mockFailSection)) throw Object.assign(new Error(mockFailWith), { tag: mockFailWith });
        return 2;
      }
      listedSeries() { return [{ id: 'series_a', addedAt: '2026-12-01T00:00:00.000Z' }, { id: 'series_b', addedAt: undefined }]; }
      uniffiDestroy() { this.record.destroyed = true; }
    },
  };
});

const mockBodies = new Map<string, string>();
jest.mock('../services/httpRequest', () => ({
  HttpTimeoutError: class extends Error {},
  withHttpResponse: async (url: string, consume: (response: Response, progress: () => void) => Promise<unknown>) =>
    consume(new Response(mockBodies.get(new URL(url).searchParams.get('action') ?? '')), () => undefined),
}));
jest.mock('../repositories/XtreamImportRepository', () => ({ storeXtreamSectionFromCore: jest.fn(async () => 2) }));
jest.mock('../repositories/XtreamSyncRepository', () => ({ syncXtreamCatalogFromCore: jest.fn(async () => ({ channels: { added: 1, modified: 0, removed: 0, unchanged: 1 } })) }));


const { downloadXtreamCatalog, downloadXtreamSection } = jest.requireActual('../services/xtreamSectionDownload.native') as typeof import('../services/xtreamSectionDownload.native');

const credentials = { username: 'bench', password: 'bench-local' };
const list = JSON.stringify(Array.from({ length: 3000 }, (_, index) => ({ stream_id: index, name: `Chaîne ${index}` })));

describe('xtreamSectionDownload.native', () => {
  beforeEach(() => {
    mockReaders.length = 0;
    mockFailWith = undefined;
    mockFailSection = undefined;
    mockBodies.set('get_live_categories', '[{"category_id":"1","category_name":"FR| SPORTS"}]');
    mockBodies.set('get_live_streams', list);
    mockBodies.set('', JSON.stringify({ user_info: { auth: 1, status: 'Active' } }));
    for (const action of ['get_vod_categories', 'get_series_categories']) mockBodies.set(action, '[]');
    for (const action of ['get_vod_streams', 'get_series']) mockBodies.set(action, '[]');
  });

  it('hands the list over byte for byte and lets the core write it with the source row', async () => {
    const section = await downloadXtreamSection('playlist2_a', 'http://127.0.0.1:8099', credentials, 'live');
    expect(section.count).toBe(2);
    const [reader] = mockReaders;
    expect(reader!.args.slice(0, 3)).toEqual(['live', 'playlist2_a', '[{"category_id":"1","category_name":"FR| SPORTS"}]']);
    expect(new TextDecoder().decode(new Uint8Array(reader!.bytes))).toBe(list);
    expect(await section.save({ name: 'Test', endpoint: 'http://127.0.0.1:8099', fingerprint: 'f' })).toBe(2);
    expect(storeXtreamSectionFromCore).toHaveBeenCalledWith('playlist2_a', 'live', expect.anything(), { name: 'Test', endpoint: 'http://127.0.0.1:8099', fingerprint: 'f', channels: 2 });
    expect(reader!.destroyed).toBe(true);
  });

  it('says why a list was refused, in the app’s own words', async () => {
    mockFailWith = 'Malformed';
    await expect(downloadXtreamSection('playlist2_a', 'http://127.0.0.1:8099', credentials, 'live')).rejects.toThrow(/incomplet ou invalide/);
    expect(mockReaders[0]!.destroyed).toBe(true);
    mockFailWith = 'InvalidEntry';
    await expect(downloadXtreamSection('playlist2_a', 'http://127.0.0.1:8099', credentials, 'live')).rejects.toThrow(/catalogue Xtream invalide/);
    mockFailWith = 'TooManyEntries';
    await expect(downloadXtreamSection('playlist2_a', 'http://127.0.0.1:8099', credentials, 'live')).rejects.toThrow(/250 000/);
  });

  it('refreshes from the three lists the core read, after the account, and frees them once written', async () => {
    const onAccount = jest.fn();
    const catalog = await downloadXtreamCatalog('playlist2_a', 'http://127.0.0.1:8099', credentials, onAccount);
    expect(onAccount).toHaveBeenCalledWith(expect.objectContaining({ state: 'active' }));
    expect(mockReaders.map((reader) => reader.args[0])).toEqual(['live', 'vod', 'series']);
    expect(catalog.counts).toEqual({ channels: 2, movies: 2, series: 2 });
    expect([...catalog.listedSeries]).toEqual([['series_a', '2026-12-01T00:00:00.000Z'], ['series_b', null]]);
    const episodes = new Map([['series_a', []]]);
    await catalog.save(episodes);
    expect(syncXtreamCatalogFromCore).toHaveBeenCalledWith('playlist2_a', expect.objectContaining({ live: expect.anything(), movies: expect.anything(), series: expect.anything() }), 2, new Set(['series_a', 'series_b']), episodes);
    expect(mockReaders.every((reader) => reader.destroyed)).toBe(true);
  });

  it('frees the lists already read when a later one is refused', async () => {
    mockFailWith = 'Malformed';
    mockFailSection = 'vod';
    await expect(downloadXtreamCatalog('playlist2_a', 'http://127.0.0.1:8099', credentials)).rejects.toThrow(/incomplet ou invalide/);
    expect(mockReaders.map((reader) => [reader.args[0], reader.destroyed])).toEqual([['live', true], ['vod', true]]);
  });
});
