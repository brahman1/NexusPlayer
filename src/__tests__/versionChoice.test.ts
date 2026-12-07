import * as migrations from '../storage/migrations';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { refreshSearchTerms } from '../repositories/searchIndex';
import { ensureCatalogIndexes } from '../storage/catalogIndexes';

type Sqlite = { exec(sql: string): void; close(): void; prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): unknown } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite };

let db: Sqlite;
let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

// La casa de papel from one source, in two versions: « Mon abonnement » (no language, listed first) and
// « Français ». Each lists episodes 1 and 2; the app is in French.
const run = (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params);
function canonical(id: string, kind: string, title: string, parent: string | null = null, episode: number | null = null) {
  run("INSERT INTO canonical_contents(id,kind,title,search_key,metadata_json,status,adult,parent_id,season_number,episode_number,created_at,updated_at) VALUES(?,?,?,?,'{}','verified',0,?,?,?,'now','now')",
    id, kind, title, title.toLowerCase(), parent, episode === null ? null : 1, episode);
}
function copy(legacyKind: 'series' | 'episode', legacyId: string, canonicalId: string, language: string | null) {
  run(`INSERT INTO aggregation_sources(id,playlist_id,origin_kind,origin_id,legacy_kind,legacy_id,canonical_id,raw_json,normalized_json,decision_json,fingerprint,language)
    VALUES(?,'p',?,?,?,?,?,?,?,'{}','f',?)`, `s:${legacyId}`, legacyKind, legacyId, legacyKind, legacyId, canonicalId, JSON.stringify({ name: 'La casa de papel' }), JSON.stringify(language ? { language } : {}), language);
}
function version(seriesId: string, language: string | null, episodes: number[]) {
  run("INSERT INTO series(id,playlist_id,name) VALUES(?,'p','La casa de papel')", seriesId);
  copy('series', seriesId, 'casa', language);
  for (const number of episodes) {
    run("INSERT INTO episodes(id,series_id,season_number,episode_number,name,display_name,stream_url) VALUES(?,?,1,?,?,'',?)", `${seriesId}-e${number}`, seriesId, number, `E${number}`, `xtream://series/${seriesId}-${number}.mkv`);
    // Episodes carry no language of their own: theirs is their series'.
    copy('episode', `${seriesId}-e${number}`, `casa-e${number}`, null);
  }
}
function watched(episodeId: string, canonicalId: string) {
  run("INSERT INTO watch_progress(media_id,media_kind,position_seconds,duration_seconds,updated_at) VALUES(?,'episode',600,3000,'2026-12-06T20:00:00Z')", episodeId);
  run("INSERT INTO canonical_user_state(canonical_id,position,duration,progress_updated_at) VALUES(?,600,3000,'2026-12-06T20:00:00Z')", canonicalId);
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:');
  for (let n = 1; n <= migrations.DATABASE_VERSION; n++) db.exec((migrations as unknown as Record<string, string>)[`migrationV${n}`]!);
  mockDatabase = {
    getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params),
    getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) ?? null,
    runAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params),
    execAsync: async (sql: string) => db.exec(sql),
  };
  run("INSERT INTO playlists(id,name,source_kind,sync_status,created_at,updated_at) VALUES('p','Mon abonnement','xtream','ready','now','now')");
  canonical('casa', 'series', 'La casa de papel');
  canonical('casa-e1', 'episode', 'Épisode 1', 'casa', 1);
  canonical('casa-e2', 'episode', 'Épisode 2', 'casa', 2);
  version('abo', null, [1, 2]);
  version('fr', 'fr', [1, 2]);
  await refreshSearchTerms(mockDatabase as Parameters<typeof refreshSearchTerms>[0], ['casa']);
  db.exec('UPDATE search_index_state SET ready=1');
  await ensureCatalogIndexes();
});
afterEach(() => db.close());

describe('the version a viewer lands on', () => {
  it('search opens the version in the app language, not the first listed', async () => {
    const found = await aggregationRepository.search('casa de papel', { languages: ['fr'], countries: ['FR'] });
    expect(found.find((item) => item.kind === 'series')?.id).toBe('fr');
  });

  it('a series page lists the episodes of its own version', async () => {
    expect((await aggregationRepository.episodes('abo')).map((row) => row.id)).toEqual(['abo-e1', 'abo-e2']);
    expect((await aggregationRepository.episodes('fr')).map((row) => row.id)).toEqual(['fr-e1', 'fr-e2']);
  });

  it('a version missing an episode lists it from another version, in the app language first', async () => {
    run("DELETE FROM episodes WHERE id='abo-e2'");
    run("UPDATE aggregation_sources SET available=0 WHERE legacy_id='abo-e2'");
    version('en', 'en', [2]);
    expect((await aggregationRepository.episodes('abo')).map((row) => row.id)).toEqual(['abo-e1', 'fr-e2']);
  });

  it('« Reprendre » goes on with the copy the viewer played, else the one in the app language', async () => {
    watched('abo-e1', 'casa-e1');
    expect((await aggregationRepository.continuing()).map((row) => row.mediaId)).toEqual(['abo-e1']);
    run('DELETE FROM watch_progress');
    expect((await aggregationRepository.continuing()).map((row) => row.mediaId)).toEqual(['fr-e1']);
  });

  it('a series page resumes in its own version', async () => {
    watched('abo-e1', 'casa-e1');
    expect((await aggregationRepository.resumeSeries('fr'))?.id).toBe('fr-e1');
    expect((await aggregationRepository.resumeSeries('abo'))?.id).toBe('abo-e1');
  });

  it('the next episode stays in the version being watched', async () => {
    expect((await aggregationRepository.nextEpisode('abo-e1'))?.id).toBe('abo-e2');
    expect((await aggregationRepository.nextEpisode('fr-e1'))?.id).toBe('fr-e2');
  });
});
