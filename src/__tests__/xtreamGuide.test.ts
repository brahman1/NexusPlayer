import * as migrations from '../storage/migrations';
import { coordinateDatabaseWrites } from '../storage/databaseWrites';
import { createXmltvStream, parseXmltv } from '../services/xmltvParser';
import { syncXtreamGuide, syncXtreamGuides } from '../services/xtreamGuide';
import { guideLoading, subscribeGuideUpdates } from '../services/guideUpdates';
import { fetch as streamingFetch } from 'expo/fetch';
import { EpgRepository } from '../repositories/EpgRepository';

type Sqlite = { exec(sql: string): void; close(): void; prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): { changes: number | bigint } } };
/* eslint-disable @typescript-eslint/no-require-imports */
const { mkdtempSync, rmSync } = require('node:fs') as { mkdtempSync(prefix: string): string; rmSync(path: string, options: { recursive: boolean; force: boolean }): void };
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };
const { gzipSync } = require('node:zlib') as { gzipSync(input: string): Uint8Array };
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string, options?: { enableForeignKeyConstraints?: boolean }) => Sqlite };
/* eslint-enable @typescript-eslint/no-require-imports */

const connection = (db: Sqlite) => ({
  execAsync: async (sql: string) => db.exec(sql),
  runAsync: async (sql: string, ...params: unknown[]) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
  getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params),
  getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) ?? null,
  withTransactionAsync: async (task: () => Promise<void>) => {
    db.exec('BEGIN');
    try { await task(); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
  },
  closeAsync: async () => db.close(),
});

let directory: string;
let main: Sqlite;
let mockDatabase: unknown;
let mockBatchWriter: () => Promise<unknown>;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase, openBatchWriter: () => mockBatchWriter() }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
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
  main = new DatabaseSync(file);
  main.exec('PRAGMA journal_mode = WAL;');
  for (let version = 1; version <= migrations.DATABASE_VERSION; version++) main.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
  mockDatabase = coordinateDatabaseWrites(connection(main) as never, async () => connection(new DatabaseSync(file)) as never);
  mockBatchWriter = async () => {
    const writer = connection(new DatabaseSync(file));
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
    for (const piece of [1, 5, 13, 64, xml.length]) {
      const found: string[] = [];
      const stream = createXmltvStream((channel) => channel !== 'Other.uk', (item) => found.push(`${item.channelTvgId} ${item.title}`));
      for (let at = 0; at < xml.length; at += piece) stream.push(xml.slice(at, at + piece));
      stream.end();
      expect(found).toEqual(parseXmltv(xml).filter((item) => item.channelTvgId !== 'Other.uk').map((item) => `${item.channelTvgId} ${item.title}`));
    }
  });
});

describe('the guide of an Xtream source', () => {
  const now = Date.now();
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
