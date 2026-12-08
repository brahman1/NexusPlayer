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
  db.prepare("SELECT origin_id AS id,raw_json FROM aggregation_sources WHERE origin_kind='movie' ORDER BY origin_id").all() as { id: string; raw_json: string }[];

describe('raw_json of a classified source', () => {
  it('keeps only what classification reads', () => {
    const raw = { sourceId: 's', playlistId: 'p', legacyKind: 'movie', legacyId: 'm', sourceKind: 'xtream', providerId: null, name: 'Heat',
      category: '', tvgId: null, language: null, country: null, year: 1995, genre: null, season: null, episode: null, duration: null,
      parentId: null, payload: { ...record(1), parentName: 'Heat saga' } } as Parameters<typeof normalizationInput>[0];
    expect(normalizationInput(raw)).toEqual({ ...raw, payload: { plot: 'Story 1', tmdb: '501', parentName: 'Heat saga' } });
  });

  it('is written small, still matches the old full form after an update, and ignores artwork changes', async () => {
    const db = catalog();
    const repository = new AggregationRepository();
    expect((await repository.ensure()).processed).toBe(3);
    const written = sources(db);
    expect(written).toHaveLength(3);
    for (const { raw_json } of written) {
      const value = JSON.parse(raw_json);
      expect(value.payload).toEqual({ plot: expect.any(String), tmdb: expect.any(String), parentName: null });
      expect(value.name).toMatch(/^Film \d$/);
      expect(value.url).toMatch(/^https:\/\/example\.org\//);
    }

    // Only the artwork of m0 changes: nothing is classified again.
    db.prepare("UPDATE aggregation_payloads SET payload=? WHERE legacy_id='m0'").run(JSON.stringify(record(0, 'https://img.example/b.jpg')));
    expect(await repository.ensure()).toMatchObject({ processed: 0, unchanged: 3 });

    // A database written before raw_json was trimmed held the provider's whole record: still matched after the update.
    const full = db.prepare('UPDATE aggregation_sources SET raw_json=? WHERE origin_id=?');
    written.forEach(({ id, raw_json }, i) => {
      const value = JSON.parse(raw_json);
      full.run(JSON.stringify({ ...value, payload: { ...record(i, i ? undefined : 'https://img.example/b.jpg'), parentName: value.payload.parentName } }), id);
    });
    // A field classification reads changes: only that source is classified again, and written small.
    db.prepare("UPDATE aggregation_payloads SET payload=? WHERE legacy_id='m1'").run(JSON.stringify({ ...record(1), plot: 'Another story' }));
    expect(await repository.ensure()).toMatchObject({ processed: 1, unchanged: 2 });
    expect(JSON.parse(sources(db)[1]!.raw_json).payload).toEqual({ plot: 'Another story', tmdb: '501', parentName: null });
    expect(sources(db)[0]!.raw_json).toContain('youtube_trailer');
    db.close();
  });
});
