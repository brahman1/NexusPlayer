import { replaceM3uContentFromCore, storeM3uImportFromCore } from '../repositories/M3uImportRepository';

// The Android reading of an M3U playlist: the bytes go to the Rust core (here a stand-in that records what
// it is handed), which writes the channels; its refusals read as the JavaScript path's.
const mockReaders: { args: unknown[]; bytes: number[]; chunks: number; destroyed: boolean }[] = [];
let mockFailWith: string | undefined;

jest.mock('nexus-core', () => ({
  M3uError: { instanceOf: (error: unknown) => error instanceof Error && 'tag' in error },
  M3uError_Tags: { Unreadable: 'Unreadable', TooLarge: 'TooLarge', RecordTooLarge: 'RecordTooLarge' },
  M3uReader: class {
    private readonly record: (typeof mockReaders)[number];
    constructor(...args: unknown[]) {
      this.record = { args, bytes: [], chunks: 0, destroyed: false };
      mockReaders.push(this.record);
    }
    push(chunk: ArrayBuffer) { this.record.chunks += 1; this.record.bytes.push(...new Uint8Array(chunk)); }
    finish() {
      if (mockFailWith) throw Object.assign(new Error(mockFailWith), { tag: mockFailWith });
      return { channels: 2, duplicates: 1, ignored: 3, epgUrls: ['http://epg.test/a.xml'], fingerprint: 'source_x' };
    }
    uniffiDestroy() { this.record.destroyed = true; }
  },
}));
jest.mock('../repositories/M3uImportRepository', () => ({
  storeM3uImportFromCore: jest.fn(async () => undefined),
  replaceM3uContentFromCore: jest.fn(async () => ({ added: 1, modified: 0, removed: 0, unchanged: 1 })),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readM3uBytes, readM3uResponse } = require('../services/m3uRead.android') as typeof import('../services/m3uRead.android');

const playlist = new TextEncoder().encode(`#EXTM3U\n${Array.from({ length: 4000 }, (_, index) => `#EXTINF:-1,Chaîne ${index}\nhttp://a.test/${index}`).join('\n')}`);

describe('m3uRead.android', () => {
  beforeEach(() => { mockReaders.length = 0; mockFailWith = undefined; });

  it('hands a file over 64 KB at a time and lets the core write it after the source row', async () => {
    const read = await readM3uBytes('playlist_a', playlist, 'utf-8');
    const [reader] = mockReaders;
    expect(reader!.args).toEqual(['playlist_a', 'utf-8', expect.anything()]);
    expect(reader!.chunks).toBe(Math.ceil(playlist.byteLength / 65536));
    expect(new Uint8Array(reader!.bytes)).toEqual(playlist);
    expect([read.channelCount, read.duplicateCount, read.ignoredCount, read.fingerprint]).toEqual([2, 1, 3, 'source_x']);
    await read.store({ playlistId: 'playlist_a', name: 'Liste', sourceKind: 'm3u-file', endpoint: 'file:///l.m3u', sourceFingerprint: 'source_x' });
    expect(storeM3uImportFromCore).toHaveBeenCalledWith(expect.objectContaining({ playlistId: 'playlist_a', channelCount: 2 }), expect.anything());
    expect(reader!.destroyed).toBe(true);
  });

  it('streams a download and replaces the channels at a refresh', async () => {
    const read = await readM3uResponse('playlist_a', new Response(playlist), null);
    expect(new Uint8Array(mockReaders[0]!.bytes)).toEqual(playlist);
    expect(await read.replace('playlist_a', { etag: 'e', lastModified: null })).toEqual({ added: 1, modified: 0, removed: 0, unchanged: 1 });
    expect(replaceM3uContentFromCore).toHaveBeenCalledWith('playlist_a', expect.anything(), 2, { etag: 'e', lastModified: null });
    expect(mockReaders[0]!.destroyed).toBe(true);
  });

  it('says why a playlist was refused, in the app’s own words, and frees it', async () => {
    mockFailWith = 'Unreadable';
    await expect(readM3uBytes('playlist_a', playlist)).rejects.toThrow(/illisible|Unreadable/);
    expect(mockReaders[0]!.destroyed).toBe(true);
    mockFailWith = 'TooLarge';
    await expect(readM3uBytes('playlist_a', playlist)).rejects.toThrow(/25 Mo|25 MB/);
  });
});
