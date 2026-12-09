import { coordinateDatabaseWrites } from '../storage/databaseWrites';
import { createXmltvStream, parseXmltv, type ParsedXmltvProgramme } from '../services/xmltvParser';
import { stableId } from '../utils/ids';
import { syncXtreamGuide, syncXtreamGuides } from '../services/xtreamGuide';
import { guideLoading, subscribeGuideUpdates } from '../services/guideUpdates';
import { fetch as streamingFetch } from 'expo/fetch';
import NetInfo from '@react-native-community/netinfo';
import { EpgRepository } from '../repositories/EpgRepository';
import * as searchIndex from '../repositories/searchIndex';
import { catalogOrganizing } from '../services/catalogOrganizing';
import { migrate, openSqlite, sqliteConnection as connection, type Sqlite } from '../testSupport/sqliteConnection';

/* eslint-disable @typescript-eslint/no-require-imports */
const { mkdtempSync, rmSync } = require('node:fs') as { mkdtempSync(prefix: string): string; rmSync(path: string, options: { recursive: boolean; force: boolean }): void };
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };
const { gunzipSync, gzipSync } = require('node:zlib') as { gzipSync(input: string): Uint8Array; gunzipSync(input: Uint8Array): Uint8Array };
/* eslint-enable @typescript-eslint/no-require-imports */


let directory: string;
let main: Sqlite;
let mockDatabase: unknown;
let mockBatchWriter: () => Promise<unknown>;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase, openBatchWriter: () => mockBatchWriter() }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
let mockCoreReader: ((channels: string[], from: string, to: string) => unknown) | undefined;
jest.mock('../services/guideReader', () => ({ createCoreGuideReader: (channels: string[], from: string, to: string) => mockCoreReader?.(channels, from, to) ?? null }));
jest.mock('../storage/credentialVault', () => ({ loadCredentials: async () => ({ username: 'bench', password: 'bench-local' }) }));

const hour = 60 * 60 * 1000;
const stamp = (time: number) => new Date(time).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
const programme = (channel: string, start: number, title: string) =>
  `<programme start="${stamp(start)}" stop="${stamp(start + hour)}" channel="${channel}"><title lang="fr">${title}</title><desc>À propos de ${title}</desc></programme>`;
const guide = (...programmes: string[]) => `<?xml version="1.0" encoding="UTF-8"?><tv><channel id="TF1.fr"><display-name>TF1</display-name></channel>${programmes.join('\n')}</tv>`;
// Like a streamed provider response: the guide arrives in small pieces, cut anywhere.
function respond(body: Uint8Array | string, piece = 7) {
  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
  let at = 0;
  return jest.fn(async () => ({
    ok: true, status: 200, headers: new Headers(),
    body: { getReader: () => ({ read: async () => (at >= bytes.length ? { done: true } : { done: false, value: bytes.slice(at, at += piece) }), releaseLock: () => undefined }) },
  })) as unknown as typeof fetch;
}
const account = { username: 'bench', password: 'bench-local' };

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'nexus-guide-'));
  const file = join(directory, 'nexus.db');
  main = openSqlite(file, true);
  main.exec('PRAGMA journal_mode = WAL;');
  migrate(main);
  mockDatabase = coordinateDatabaseWrites(connection(main) as never, async () => connection(openSqlite(file, true)) as never);
  mockBatchWriter = async () => {
    const writer = connection(openSqlite(file, true));
    return { transaction: (task: (db: unknown) => Promise<void>) => writer.withTransactionAsync(() => task(writer)), close: writer.closeAsync };
  };
  main.exec(`INSERT INTO playlists(id, name, source_kind, endpoint, created_at, updated_at) VALUES ('p', 'Source', 'xtream', 'http://provider.test', '', '');
    INSERT INTO channels(id, playlist_id, name, stream_url, tvg_id, tvg_name) VALUES ('c1', 'p', 'FR: TF1 HD', 'xtream://live/1.ts', 'TF1.fr', 'FR: TF1 HD'),
      ('c2', 'p', 'FR: TF1 4K', 'xtream://live/2.ts', 'TF1.fr', 'FR: TF1 4K'), ('c3', 'p', 'FR: M6', 'xtream://live/3.ts', 'M6.fr', 'FR: M6');`);
});
afterEach(() => { main.close(); rmSync(directory, { recursive: true, force: true }); });

describe('reading a guide as it arrives', () => {
  it('finds the same programmes as reading it whole, wherever the pieces are cut', () => {
    const now = Date.UTC(2026, 11, 4, 20);
    const xml = guide(programme('TF1.fr', now, 'Journal &amp; météo'), programme('M6.fr', now, 'Capital'), programme('Other.uk', now, 'News'));
    const bytes = new TextEncoder().encode(xml);
    for (const piece of [1, 5, 13, 64, bytes.length]) {
      const found: string[] = [];
      const stream = createXmltvStream({ wanted: (channel) => channel !== 'Other.uk' }, (item) => found.push(`${item.channelTvgId} ${item.title}`));
      for (let at = 0; at < bytes.length; at += piece) stream.push(bytes.subarray(at, at + piece));
      stream.end();
      expect(found).toEqual(parseXmltv(xml).filter((item) => item.channelTvgId !== 'Other.uk').map((item) => `${item.channelTvgId} ${item.title}`));
    }
  });

  it('keeps a programme written in capitals whatever piece cuts it', () => {
    const now = Date.UTC(2026, 11, 4, 20);
    const xml = guide(programme('TF1.fr', now, 'Journal'), programme('TF1.fr', now + hour, 'Film').replace(/programme/g, 'PROGRAMME'), programme('TF1.fr', now + 2 * hour, 'Météo'));
    const bytes = new TextEncoder().encode(xml);
    for (let piece = 1; piece <= 400; piece += 7) {
      const found: string[] = [];
      const stream = createXmltvStream({ wanted: () => true }, (item) => found.push(item.title));
      for (let at = 0; at < bytes.length; at += piece) stream.push(bytes.subarray(at, at + piece));
      stream.end();
      expect(found).toEqual(['Journal', 'Film', 'Météo']);
    }
  });
});

describe('the guide of an Xtream source', () => {
  const now = Date.now();
  afterEach(() => { mockCoreReader = undefined; });

  it('lets the core read and write the guide when the app has it, with the same programmes', async () => {
    const xml = guide(programme('TF1.fr', now - hour / 2, 'Journal'), programme('TF1.fr', now + hour / 2, 'Film'),
      programme('M6.fr', now - 10 * hour, 'Fini'), programme('Other.uk', now, 'Pas à nous'));
    // The core's part (`core/src/guide.rs`, compared by `npm run verify:guide`): here TypeScript's reader behind its calls.
    const calls: string[] = [];
    mockCoreReader = (channels, from, to) => {
      const bytes: number[] = [];
      let kept: ParsedXmltvProgramme[] = [], waiting: ParsedXmltvProgramme[] = [];
      calls.push(`open ${[...channels].sort().join(',')}`);
      return {
        push: (piece: Uint8Array) => { bytes.push(...piece); return waiting.length; },
        finish: () => {
          const stream = createXmltvStream({ wanted: (channel) => channels.includes(channel), window: { from, to } }, (item) => { kept.push(item); waiting.push(item); });
          stream.push(gunzipSync(Uint8Array.from(bytes)));
          stream.end();
          return waiting.length;
        },
        programmes: () => kept.length,
        titles: () => [...new Set(kept.map((item) => item.title))],
        store: async (db: { runAsync(sql: string, ...values: unknown[]): Promise<unknown> }, playlistId: string, syncStamp: number) => {
          calls.push(`store ${waiting.length}`);
          for (const row of waiting) {
            await db.runAsync('INSERT INTO epg_programmes (id, playlist_id, channel_tvg_id, title, description, starts_at, ends_at, sync_stamp) VALUES (?,?,?,?,?,?,?,?)',
              stableId('epg', `${playlistId}:${row.channelTvgId}:${row.startsAt}`), playlistId, row.channelTvgId, row.title, row.description, row.startsAt, row.endsAt, syncStamp);
          }
          const stored = waiting.length;
          waiting = [];
          return stored;
        },
        close: () => { calls.push('close'); kept = []; },
      };
    };
    expect(await syncXtreamGuide('p', 'http://provider.test/', account, respond(gzipSync(xml)))).toBe(2);
    expect(calls).toEqual(['open M6.fr,TF1.fr', 'store 2', 'close']);
    const [current, next] = await new EpgRepository().nowNext('p', 'TF1.fr', 'FR: TF1 HD', 'FR: TF1 HD');
    expect([current?.title, next?.title]).toEqual(['Journal', 'Film']);
    expect(await searchIndex.searchProgrammes(mockDatabase as never, 'film')).toEqual([expect.objectContaining({ title: 'Film' })]);
  });

  it('keeps the programmes of its channels for the next two days, and shows what is on now', async () => {
    const xml = guide(programme('TF1.fr', now - hour / 2, 'Journal'), programme('TF1.fr', now + hour / 2, 'Film'),
      programme('M6.fr', now - 10 * hour, 'Fini'), programme('M6.fr', now + 72 * hour, 'Trop loin'), programme('Other.uk', now, 'Pas à nous'));
    expect(await syncXtreamGuide('p', 'http://provider.test/', account, respond(gzipSync(xml)))).toBe(2);
    const [current, next] = await new EpgRepository().nowNext('p', 'TF1.fr', 'FR: TF1 HD', 'FR: TF1 HD');
    expect([current?.title, next?.title]).toEqual(['Journal', 'Film']);
    // The account never reaches the database.
    const source = main.prepare("SELECT endpoint, last_error FROM epg_sources WHERE playlist_id = 'p'").get() as { endpoint: string; last_error: string | null };
    expect(source).toEqual({ endpoint: 'http://provider.test/xmltv.php', last_error: null });
    expect(JSON.stringify(main.prepare('SELECT * FROM epg_programmes').all())).not.toContain('bench-local');
  });

  it('replaces the previous guide, and keeps it when a download fails', async () => {
    await syncXtreamGuide('p', 'http://provider.test', account, respond(guide(programme('TF1.fr', now, 'Ancien'), programme('M6.fr', now, 'Capital'))));
    await syncXtreamGuide('p', 'http://provider.test', account, respond(guide(programme('TF1.fr', now, 'Nouveau'))));
    expect(main.prepare('SELECT title FROM epg_programmes ORDER BY title').all()).toEqual([{ title: 'Nouveau' }]);

    const broken = jest.fn(async () => ({ ok: false, status: 503, headers: new Headers() })) as unknown as typeof fetch;
    await expect(syncXtreamGuide('p', 'http://provider.test', account, broken)).rejects.toThrow('503');
    expect(main.prepare('SELECT title FROM epg_programmes').all()).toEqual([{ title: 'Nouveau' }]);
    expect((main.prepare("SELECT last_error FROM epg_sources WHERE playlist_id = 'p'").get() as { last_error: string }).last_error).toContain('503');
  });

  it('tells the open screens of its first programmes and of its end', async () => {
    let heard = 0;
    const unsubscribe = subscribeGuideUpdates(() => { heard++; });
    await syncXtreamGuide('p', 'http://provider.test', account, respond(guide(programme('TF1.fr', now, 'Journal'))));
    unsubscribe();
    // One batch here: heard once when written, once at the end.
    expect(heard).toBe(2);
  });

  it('waits for Wi-Fi on a phone on mobile data', async () => {
    jest.mocked(streamingFetch).mockClear();
    jest.mocked(streamingFetch).mockImplementation(respond(guide(programme('TF1.fr', now, 'Journal'))) as never);
    jest.mocked(NetInfo.fetch).mockResolvedValueOnce({ type: 'cellular', isConnected: true, details: { isConnectionExpensive: true } } as never);
    await syncXtreamGuides();
    expect(streamingFetch).not.toHaveBeenCalled();
    // Back on Wi-Fi: downloaded.
    await syncXtreamGuides();
    expect(streamingFetch).toHaveBeenCalled();
  });

  it('tries a failed guide again when asked, five minutes after the failure at the earliest', async () => {
    jest.mocked(streamingFetch).mockImplementation(respond(guide(programme('TF1.fr', now, 'Journal'))) as never);
    const failed = (minutesAgo: number) => main.prepare(`INSERT INTO epg_sources (playlist_id, endpoint, expires_at, last_error) VALUES ('p', 'x', ?, 'database is locked')
      ON CONFLICT(playlist_id) DO UPDATE SET expires_at = excluded.expires_at, last_error = excluded.last_error`).run(new Date(Date.now() + hour - minutesAgo * 60_000).toISOString());
    const programmes = () => (main.prepare('SELECT COUNT(*) AS count FROM epg_programmes').get() as { count: number }).count;
    failed(1);
    await syncXtreamGuides({ retryFailed: true });
    expect(programmes()).toBe(0);
    failed(10);
    await syncXtreamGuides();
    expect(programmes()).toBe(0);
    const loading: boolean[] = [];
    const unsubscribe = subscribeGuideUpdates(() => loading.push(guideLoading()));
    await syncXtreamGuides({ retryFailed: true });
    unsubscribe();
    expect(programmes()).toBe(1);
    // The screens hear that the guide is loading, then that it is done.
    expect(loading[0]).toBe(true);
    expect(loading.at(-1)).toBe(false);
    expect(guideLoading()).toBe(false);
  });
});

describe('the title words of a guide', () => {
  const now = Date.now();
  const xml = guide(programme('TF1.fr', now, 'Journal de 20h'), programme('TF1.fr', now + hour, 'Météo'), programme('M6.fr', now, 'Journal de 20h'));
  const stored = () => (main.prepare('SELECT term, title FROM epg_title_terms').all() as { term: string; title: string }[]).map((row) => `${row.term} ${row.title}`).sort();
  // What indexing each title, then pruning the others, gives.
  const wordsOf = (...titles: string[]) => titles.flatMap((title) => searchIndex.indexTerms([title]).map((term) => `${term} ${title}`)).sort();
  const indexed = (spy: jest.SpyInstance) => spy.mock.calls.flatMap(([, titles]) => [...(titles as Iterable<string>)]).sort();
  async function until(condition: () => boolean) {
    for (let turn = 0; !condition(); turn++) {
      if (turn > 1000) throw new Error('The guide never reached the expected step.');
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  }

  it('are left to the end of a catalog classification, the guide stored and recorded at once', async () => {
    // A title of an earlier guide, which the new one no longer lists.
    main.exec(`INSERT INTO epg_programmes (id, playlist_id, channel_tvg_id, title, starts_at, ends_at) VALUES ('old', 'p', 'TF1.fr', 'Ancien', '${new Date(now).toISOString()}', '${new Date(now + hour).toISOString()}');
      INSERT INTO epg_title_terms (term, title) VALUES ('ancien', 'Ancien');`);
    const index = jest.spyOn(searchIndex, 'indexProgrammeTitles');
    jest.mocked(streamingFetch).mockImplementation(respond(xml) as never);
    catalogOrganizing.set(true);
    try {
      // The guides' job ends while the classification goes on: the next source's guide would not wait.
      await syncXtreamGuides();
      expect(guideLoading()).toBe(false);
      expect(main.prepare('SELECT title FROM epg_programmes ORDER BY title').all()).toEqual([{ title: 'Journal de 20h' }, { title: 'Journal de 20h' }, { title: 'Météo' }]);
      expect((main.prepare("SELECT last_error FROM epg_sources WHERE playlist_id = 'p'").get() as { last_error: string | null }).last_error).toBeNull();
      expect(index).not.toHaveBeenCalled();
      // No word yet, should the app stop now: search reads the titles, the next start indexes them.
      expect((main.prepare('SELECT programmes_ready AS ready FROM search_index_state').get() as { ready: number }).ready).toBeLessThan(1);
      expect((await searchIndex.searchProgrammes(connection(main) as never, 'Journal')).map((row) => row.title)).toEqual(['Journal de 20h', 'Journal de 20h']);
      catalogOrganizing.set(false);
      await until(() => (main.prepare('SELECT programmes_ready AS ready FROM search_index_state').get() as { ready: number }).ready === 1);
      // Built once the classification is over (its own end may have come first), the earlier title's gone.
      expect(stored()).toEqual(wordsOf('Journal de 20h', 'Météo'));
    } finally {
      catalogOrganizing.set(false);
      index.mockRestore();
    }
  });

  it('are written at once when no classification runs', async () => {
    const index = jest.spyOn(searchIndex, 'indexProgrammeTitles');
    try {
      expect(await syncXtreamGuide('p', 'http://provider.test', account, respond(xml))).toBe(3);
      expect(indexed(index)).toEqual(['Journal de 20h', 'Météo']);
      expect(stored()).toEqual(wordsOf('Journal de 20h', 'Météo'));
    } finally {
      index.mockRestore();
    }
  });
});
