import { storeXtreamSectionFromCore } from '../repositories/XtreamImportRepository';

// The Android import of an Xtream section: the list goes to the Rust core as it downloads (here a stand-in
// that records what it is handed), and the core's refusals read as the JavaScript reader's.
const mockReaders: { args: unknown[]; bytes: number[]; destroyed: boolean; fail?: string }[] = [];
let mockFailWith: string | undefined;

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
      finish() {
        if (mockFailWith) throw Object.assign(new Error(mockFailWith), { tag: mockFailWith });
        return 2;
      }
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


// eslint-disable-next-line @typescript-eslint/no-require-imports
const { downloadXtreamSection } = require('../services/xtreamSectionDownload.android') as typeof import('../services/xtreamSectionDownload.android');

const credentials = { username: 'bench', password: 'bench-local' };
const list = JSON.stringify(Array.from({ length: 3000 }, (_, index) => ({ stream_id: index, name: `Chaîne ${index}` })));

describe('xtreamSectionDownload.android', () => {
  beforeEach(() => {
    mockReaders.length = 0;
    mockFailWith = undefined;
    mockBodies.set('get_live_categories', '[{"category_id":"1","category_name":"FR| SPORTS"}]');
    mockBodies.set('get_live_streams', list);
  });

  it('hands the list over byte for byte and lets the core write it with the source row', async () => {
    const section = await downloadXtreamSection('playlist2_a', 'http://127.0.0.1:8099', credentials, 'live');
    expect(section.count).toBe(2);
    const [reader] = mockReaders;
    expect(reader!.args.slice(0, 3)).toEqual(['live', 'playlist2_a', '[{"category_id":"1","category_name":"FR| SPORTS"}]']);
    expect(new TextDecoder().decode(new Uint8Array(reader!.bytes))).toBe(list);
    expect(await section.save({ name: 'Test', endpoint: 'http://127.0.0.1:8099', fingerprint: 'f' })).toBe(2);
    expect(storeXtreamSectionFromCore).toHaveBeenCalledWith('playlist2_a', expect.anything(), { name: 'Test', endpoint: 'http://127.0.0.1:8099', fingerprint: 'f', channels: 2 });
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
});
