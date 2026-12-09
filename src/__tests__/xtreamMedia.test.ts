import { migrate, openSqlite, sqliteConnection, type Sqlite } from '../testSupport/sqliteConnection';
import { storeXtreamLiveSource, storeXtreamSection } from '../repositories/XtreamImportRepository';
import type { XtreamSection } from '../services/xtreamClient';
import { downloadXtreamCatalog, downloadXtreamSection } from '../services/xtreamSectionDownload';
import { refreshXtreamPlaylist } from '../services/xtreamImportService';
import type { Playlist } from '../types/domain';
import { loadCredentials } from '../storage/credentialVault';
import { mediaPlan } from '../storage/mediaPlan';
import { mediaAdvice, nightStartAfter } from '../services/mediaAdvice';
import { chooseXtreamMedia, isMediaDue, isMediaReminderDue, loadXtreamMedia, MEDIA_REMINDER_AFTER_MS, runDueMediaLoads } from '../services/xtreamMedia';

let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn(), beginImportMarks: jest.fn() }));
jest.mock('../services/catalogInvalidation', () => ({ invalidateCatalogData: jest.fn(), subscribeCatalogInvalidation: jest.fn(() => () => undefined) }));
jest.mock('../services/xtreamSectionDownload', () => ({ downloadXtreamSection: jest.fn(), downloadXtreamCatalog: jest.fn() }));
jest.mock('../storage/credentialVault', () => ({ loadCredentials: jest.fn(), saveCredentials: jest.fn(), deleteCredentials: jest.fn() }));
jest.mock('../repositories/AggregationRepository', () => ({ aggregationRepository: { idle: async () => undefined, ensure: async () => undefined }, providerPayloadHead: '', providerPayloadConflict: '', serializeProviderPayload: JSON.stringify }));

// The fake server's own account, never a real one.
const credentials = { username: 'bench', password: 'bench-local' };
const endpoint = 'http://127.0.0.1:8099';
const live = { categories: [{ category_id: '1', category_name: 'FR| Info' }], items: [{ stream_id: 1, name: 'FR| Une', category_id: '1' }] };
const vod = { categories: [{ category_id: '5', category_name: 'Films' }], items: [{ stream_id: 10, name: 'Film', category_id: '5', container_extension: 'mkv' }] };
const series = { categories: [{ category_id: '7', category_name: 'Séries' }], items: [{ series_id: 20, name: 'Série', category_id: '7' }] };

let db: Sqlite;
const asked: XtreamSection[] = [];
beforeEach(() => {
  db = openSqlite();
  migrate(db);
  const connection = sqliteConnection(db);
  mockDatabase = { ...connection, withExclusiveTransactionAsync: (task: (tx: unknown) => Promise<void>) => connection.withTransactionAsync(() => task(mockDatabase)) };
  asked.length = 0;
  jest.mocked(loadCredentials).mockResolvedValue(credentials);
  jest.mocked(downloadXtreamSection).mockImplementation(async (playlistId, _endpoint, _credentials, section) => {
    asked.push(section);
    return { count: 1, save: () => (section === 'vod' ? storeXtreamSection(playlistId, 'vod', vod) : storeXtreamSection(playlistId, 'series', series)) };
  });
});
afterEach(() => { db.close(); mediaPlan.remove('p'); });
const counts = () => db.prepare(`SELECT (SELECT COUNT(*) FROM movies) AS movies, (SELECT COUNT(*) FROM series) AS series, (SELECT sync_status FROM playlists WHERE id = 'p') AS status`).get();

describe('films and series after the channels', () => {
  it('advises « now » on a TV box, « tonight » on a phone, and asks nothing on Samsung and LG', () => {
    expect(mediaAdvice({ OS: 'android', isTV: true })).toEqual({ ask: true, advised: 'now' });
    expect(mediaAdvice({ OS: 'ios', isTV: false })).toEqual({ ask: true, advised: 'tonight' });
    expect(mediaAdvice({ OS: 'web' })).toEqual({ ask: false, advised: 'now' });
  });

  it('starts « tonight » at the first 3 a.m. after the choice, local time', () => {
    const evening = new Date(2026, 11, 9, 22, 30).getTime();
    expect(new Date(nightStartAfter(evening))).toEqual(new Date(2026, 11, 10, 3, 0));
    const early = new Date(2026, 11, 10, 1, 0).getTime();
    expect(new Date(nightStartAfter(early))).toEqual(new Date(2026, 11, 10, 3, 0));
    const plan = { choice: 'tonight' as const, decidedAt: evening, remindedAt: null };
    expect(isMediaDue(plan, new Date(2026, 11, 10, 2, 59).getTime())).toBe(false);
    expect(isMediaDue(plan, new Date(2026, 11, 10, 3, 0).getTime())).toBe(true);
    expect(isMediaDue({ ...plan, choice: 'off' }, Date.now() + 10 * MEDIA_REMINDER_AFTER_MS)).toBe(false);
  });

  it('reminds of « only live TV » once, a week later', () => {
    const plan = { choice: 'off' as const, decidedAt: 0, remindedAt: null };
    expect(isMediaReminderDue(plan, MEDIA_REMINDER_AFTER_MS - 1)).toBe(false);
    expect(isMediaReminderDue(plan, MEDIA_REMINDER_AFTER_MS)).toBe(true);
    expect(isMediaReminderDue({ ...plan, remindedAt: MEDIA_REMINDER_AFTER_MS }, 2 * MEDIA_REMINDER_AFTER_MS)).toBe(false);
    mediaPlan.set('p', 'off', 0);
    mediaPlan.reminded('p', MEDIA_REMINDER_AFTER_MS);
    expect(isMediaReminderDue(mediaPlan.get('p'), 3 * MEDIA_REMINDER_AFTER_MS)).toBe(false);
  });

  it('« only live TV » downloads neither films nor series, even at the next starts', async () => {
    await storeXtreamLiveSource('p', 'Source', endpoint, 'f', live);
    chooseXtreamMedia('p', 'off');
    expect(await runDueMediaLoads(Date.now() + 30 * 24 * 3600 * 1000)).toBe(0);
    expect(asked).toEqual([]);
  });

  it('loads the films, then the series, and says they are loaded', async () => {
    await storeXtreamLiveSource('p', 'Source', endpoint, 'f', live);
    mediaPlan.set('p', 'ask');
    await loadXtreamMedia('p');
    expect(asked).toEqual(['vod', 'series']);
    expect(counts()).toEqual({ movies: 1, series: 1, status: 'ready' });
    expect(mediaPlan.choice('p')).toBe('loaded');
  });

  it('goes on after the films already saved by a load cut short', async () => {
    await storeXtreamLiveSource('p', 'Source', endpoint, 'f', live);
    await storeXtreamSection('p', 'vod', vod);
    mediaPlan.set('p', 'now');
    expect(await runDueMediaLoads()).toBe(1);
    expect(asked).toEqual(['series']);
    expect(mediaPlan.choice('p')).toBe('loaded');
  });

  it('refreshes only the channels of a source whose films and series are not chosen, all three lists once loaded', async () => {
    await storeXtreamLiveSource('p', 'Source', endpoint, 'f', live);
    jest.mocked(downloadXtreamCatalog).mockResolvedValue({ counts: { channels: 1, movies: 0, series: 0 }, listedSeries: new Map(), save: async () => ({}), release: () => undefined } as never);
    const source = { id: 'p', name: 'Source', sourceKind: 'xtream', endpoint } as Playlist;
    mediaPlan.set('p', 'ask');
    await refreshXtreamPlaylist(source);
    expect(jest.mocked(downloadXtreamCatalog).mock.calls[0]![4]).toBe(true);
    mediaPlan.set('p', 'loaded');
    await refreshXtreamPlaylist(source);
    expect(jest.mocked(downloadXtreamCatalog).mock.calls[1]![4]).toBe(false);
  });
});
