import { migrate, openSqlite, sqliteConnection } from '../testSupport/sqliteConnection';
import { AggregationRepository, normalizationInput } from '../repositories/AggregationRepository';

let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

// A provider's record: what classification reads (plot, tmdb) and what it does not (artwork, trailer, ids).
const record = (i: number, art = 'https://img.example/a.jpg') => ({ plot: `Story ${i}`, tmdb: String(500 + i), movie_image: art,
  backdrop_path: [art], youtube_trailer: 'abcdefghijk', stream_id: i, added: '1700000000', container_extension: 'mkv' });

function catalog() {
  const db = openSqlite(':memory:', true);
  migrate(db);
  db.exec("INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('p','p','xtream','now','now')");
  const movie = db.prepare("INSERT INTO movies(id,playlist_id,name,stream_url,release_year) VALUES(?,'p',?,?,2020)");
  const payload = db.prepare("INSERT INTO aggregation_payloads(playlist_id,kind,legacy_id,payload) VALUES('p','movie',?,?)");
  for (let i = 0; i < 3; i++) {
    movie.run(`m${i}`, `Film ${i}`, `https://example.org/${i}.mkv`);
    payload.run(`m${i}`, JSON.stringify(record(i)));
  }
  mockDatabase = sqliteConnection(db);
  return db;
}

const sources = (db: ReturnType<typeof openSqlite>) =>
  db.prepare("SELECT origin_id AS id,raw_json,normalized_json,raw_hash,name,url FROM aggregation_sources WHERE origin_kind='movie' ORDER BY origin_id").all() as
    { id: string; raw_json: string; normalized_json: string; raw_hash: number | null; name: string; url: string }[];

describe('what a classified source keeps', () => {
  it('reads only what classification reads', () => {
    const raw = { sourceId: 's', playlistId: 'p', legacyKind: 'movie', legacyId: 'm', sourceKind: 'xtream', providerId: null, name: 'Heat',
      category: '', tvgId: null, language: null, country: null, year: 1995, genre: null, season: null, episode: null, duration: null,
      parentId: null, payload: { ...record(1), parentName: 'Heat saga' } } as Parameters<typeof normalizationInput>[0];
    expect(normalizationInput(raw)).toEqual({ ...raw, payload: { plot: 'Story 1', tmdb: '501', parentName: 'Heat saga' } });
  });

  it('is its name, url and the hash of its normalization input, which ignores artwork changes', async () => {
    const db = catalog();
    const repository = new AggregationRepository();
    expect((await repository.ensure()).processed).toBe(3);
    const written = sources(db);
    expect(written.map(({ raw_json, normalized_json, name, url }) => [raw_json, normalized_json, name, url])).toEqual(
      [0, 1, 2].map(i => ['', '', `Film ${i}`, `https://example.org/${i}.mkv`]));
    expect(new Set(written.map(row => row.raw_hash)).size).toBe(3);
    expect(written.every(row => Number.isSafeInteger(row.raw_hash))).toBe(true);

    // Only the artwork of m0 changes: nothing is classified again.
    db.prepare("UPDATE aggregation_payloads SET payload=? WHERE legacy_id='m0'").run(JSON.stringify(record(0, 'https://img.example/b.jpg')));
    expect(await repository.ensure()).toMatchObject({ processed: 0, unchanged: 3 });

    // A field classification reads changes: only that source is classified again.
    db.prepare("UPDATE aggregation_payloads SET payload=? WHERE legacy_id='m1'").run(JSON.stringify({ ...record(1), plot: 'Another story' }));
    expect(await repository.ensure()).toMatchObject({ processed: 1, unchanged: 2 });
    const after = sources(db);
    expect(after.map(row => row.raw_hash === written[after.indexOf(row)]!.raw_hash)).toEqual([true, false, true]);

    // A row written before the hash column (V37) is classified again at the next pass.
    db.exec("UPDATE aggregation_sources SET raw_hash=NULL WHERE origin_id='m2'; UPDATE aggregation_clock SET value=value+1");
    expect(await repository.ensure()).toMatchObject({ processed: 1, unchanged: 2 });
    expect(sources(db)[2]!.raw_hash).toBe(written[2]!.raw_hash);
    db.close();
  });
});
