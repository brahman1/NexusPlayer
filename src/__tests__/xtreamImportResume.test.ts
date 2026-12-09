import { migrate, openSqlite, sqliteConnection, type Sqlite } from '../testSupport/sqliteConnection';
import { finishXtreamStagedImport, storeXtreamLiveSource, storeXtreamSection } from '../repositories/XtreamImportRepository';
import { MAX_IMPORT_RESUMES, resumeInterruptedXtreamImports } from '../services/xtreamImportResume';
import type { XtreamSection } from '../services/xtreamClient';
import { mediaPlan } from '../storage/mediaPlan';

let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));
jest.mock('../services/catalogInvalidation', () => ({ invalidateCatalogData: jest.fn() }));
jest.mock('../services/xtreamSectionDownload', () => ({ downloadXtreamSection: jest.fn() }));
jest.mock('../storage/credentialVault', () => ({ loadCredentials: jest.fn(), saveCredentials: jest.fn(), deleteCredentials: jest.fn() }));

// The fake server's own account, never a real one.
const credentials = { username: 'bench', password: 'bench-local' };
const endpoint = 'http://127.0.0.1:8099';
const live = { categories: [{ category_id: '1', category_name: 'FR| Info' }], items: [{ stream_id: 1, name: 'FR| Une', category_id: '1' }, { stream_id: 2, name: 'FR| Deux', category_id: '1' }] };
const vod = { categories: [{ category_id: '5', category_name: 'Films' }], items: [{ stream_id: 10, name: 'Film', category_id: '5', container_extension: 'mkv' }] };
const series = { categories: [{ category_id: '7', category_name: 'Séries' }], items: [{ series_id: 20, name: 'Série', category_id: '7' }] };

let db: Sqlite;
beforeEach(() => {
  db = openSqlite();
  migrate(db);
  const connection = sqliteConnection(db);
  mockDatabase = { ...connection, withExclusiveTransactionAsync: (task: (tx: unknown) => Promise<void>) => connection.withTransactionAsync(() => task(mockDatabase)) };
});
afterEach(() => db.close());

/** A start of the app after the import was left. */
const later = () => new Date(Date.now() + 60_000).toISOString();
const checkpoint = () => db.prepare('SELECT sections, attempts FROM import_checkpoints WHERE playlist_id = ?').get('p') as { sections: string; attempts: number } | undefined;
const counts = () => db.prepare(`SELECT (SELECT COUNT(*) FROM channels) AS channels, (SELECT COUNT(*) FROM movies) AS movies, (SELECT COUNT(*) FROM series) AS series, (SELECT sync_status FROM playlists WHERE id = 'p') AS status`).get();
/** A download that saves what the fake server would send, and remembers which sections were asked for. */
function fakeDownload(asked: XtreamSection[], fail?: XtreamSection) {
  return async (playlistId: string, _endpoint: string, _credentials: unknown, section: XtreamSection) => {
    asked.push(section);
    if (section === fail) throw new Error('Network request failed');
    return { save: () => (section === 'vod' ? storeXtreamSection(playlistId, 'vod', vod) : storeXtreamSection(playlistId, 'series', series)) };
  };
}

it('checkpoints each committed section and forgets the checkpoint once the import ends', async () => {
  await storeXtreamLiveSource('p', 'Source', endpoint, 'f', live);
  expect(checkpoint()).toEqual({ sections: 'live', attempts: 0 });
  await storeXtreamSection('p', 'vod', vod);
  expect(checkpoint()?.sections).toBe('live,vod');
  await finishXtreamStagedImport('p', 'Network request failed');
  // A failed import keeps its checkpoint: the next start resumes it.
  expect(checkpoint()?.sections).toBe('live,vod');
  await finishXtreamStagedImport('p', null);
  expect(checkpoint()).toBeUndefined();
});

it('resumes a killed first import after its last saved section, without downloading Live again', async () => {
  await storeXtreamLiveSource('p', 'Source', endpoint, 'f', live);
  await storeXtreamSection('p', 'vod', vod);
  // The app was killed here: the database opens with the source idle and its checkpoint in place.
  db.exec(`UPDATE playlists SET sync_status = 'idle'`);
  const asked: XtreamSection[] = [];
  expect(await resumeInterruptedXtreamImports({ download: fakeDownload(asked), credentialsOf: async () => credentials, before: later() })).toEqual(['p']);
  expect(asked).toEqual(['series']);
  expect(counts()).toEqual({ channels: 2, movies: 1, series: 1, status: 'ready' });
  expect(checkpoint()).toBeUndefined();
  // Nothing left to resume at the next start.
  expect(await resumeInterruptedXtreamImports({ download: fakeDownload(asked), credentialsOf: async () => credentials, before: later() })).toEqual([]);
  expect(asked).toEqual(['series']);
});

it('ends without films or series an import cut short before the viewer chose for them', async () => {
  await storeXtreamLiveSource('p', 'Source', endpoint, 'f', live);
  mediaPlan.set('p', 'ask');
  db.exec(`UPDATE playlists SET sync_status = 'idle'`);
  const asked: XtreamSection[] = [];
  await resumeInterruptedXtreamImports({ download: fakeDownload(asked), credentialsOf: async () => credentials, before: later() });
  expect(asked).toEqual([]);
  expect(counts()).toEqual({ channels: 2, movies: 0, series: 0, status: 'ready' });
  expect(checkpoint()).toBeUndefined();
  mediaPlan.remove('p');
});

it('marks films and series loaded once a load chosen « now » is resumed', async () => {
  await storeXtreamLiveSource('p', 'Source', endpoint, 'f', live);
  await storeXtreamSection('p', 'vod', vod);
  mediaPlan.set('p', 'now');
  db.exec(`UPDATE playlists SET sync_status = 'idle'`);
  const asked: XtreamSection[] = [];
  await resumeInterruptedXtreamImports({ download: fakeDownload(asked), credentialsOf: async () => credentials, before: later() });
  expect(asked).toEqual(['series']);
  expect(mediaPlan.choice('p')).toBe('loaded');
  mediaPlan.remove('p');
});

it('keeps trying a failing section a few starts only, then leaves it to a refresh', async () => {
  await storeXtreamLiveSource('p', 'Source', endpoint, 'f', live);
  const asked: XtreamSection[] = [];
  for (let start = 1; start <= MAX_IMPORT_RESUMES; start++) {
    expect(await resumeInterruptedXtreamImports({ download: fakeDownload(asked, 'vod'), credentialsOf: async () => credentials, before: later() })).toEqual([]);
    expect(checkpoint()).toEqual({ sections: 'live', attempts: start });
  }
  expect(await resumeInterruptedXtreamImports({ download: fakeDownload(asked, 'vod'), credentialsOf: async () => credentials, before: later() })).toEqual([]);
  expect(asked).toEqual(Array(MAX_IMPORT_RESUMES).fill('vod'));
  expect(checkpoint()).toBeUndefined();
  // Live stays installed and the source says why the rest is missing.
  expect(counts()).toEqual({ channels: 2, movies: 0, series: 0, status: 'error' });
});

it('leaves alone an import started during this run of the app', async () => {
  await storeXtreamLiveSource('p', 'Source', endpoint, 'f', live);
  const asked: XtreamSection[] = [];
  expect(await resumeInterruptedXtreamImports({ download: fakeDownload(asked), credentialsOf: async () => credentials, before: '2000-01-01T00:00:00.000Z' })).toEqual([]);
  expect(asked).toEqual([]);
  expect(checkpoint()).toEqual({ sections: 'live', attempts: 0 });
});

it('leaves an import whose credentials were never saved to a refresh', async () => {
  await storeXtreamLiveSource('p', 'Source', endpoint, 'f', live);
  const asked: XtreamSection[] = [];
  await resumeInterruptedXtreamImports({ download: fakeDownload(asked), credentialsOf: async () => null, before: later() });
  expect(asked).toEqual([]);
  expect(checkpoint()).toBeUndefined();
});
