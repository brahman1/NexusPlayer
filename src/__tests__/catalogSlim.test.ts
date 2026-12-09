import * as migrations from '../storage/migrations';
import { migrate, openSqlite, sqliteConnection } from '../testSupport/sqliteConnection';
import { AggregationRepository } from '../repositories/AggregationRepository';
import { contentHash } from '../utils/ids';

let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

describe('the lighter catalog (V37)', () => {
  it('hashes a normalization input as the Rust core does', () => {
    // Same values as `content_hashes_match_the_app` in core/src/js.rs: UTF-16 units, 53 bits.
    expect(contentHash('')).toBe(3338908027751811);
    expect(contentHash('a')).toBe(7929297801672961);
    expect(contentHash('{"name":"Été 😀","x":1}')).toBe(3676819071591422);
    expect(contentHash('x'.repeat(1000))).toBe(7451676703532859);
  });

  it('keeps the genres of a database written before it, in a table without rowid, with its index and triggers', () => {
    const db = openSqlite(':memory:', true);
    for (let version = 1; version < 37; version++) db.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
    db.exec(`INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('p','p','xtream','now','now');
      INSERT INTO canonical_contents(id,kind,title,search_key,metadata_json,status,created_at,updated_at) VALUES('c','movie','Heat','heat','{}','unresolved','now','now');
      INSERT OR IGNORE INTO canonical_categories(id,label_fr,label_en,axis) VALUES('drama','Drame','Drama','theme'),('action','Action','Action','theme');
      INSERT INTO canonical_assignments VALUES('c','drama','provider',90),('c','action','rules',80);
      INSERT INTO aggregation_sources(id,playlist_id,origin_kind,origin_id,legacy_kind,legacy_id,canonical_id,raw_json,normalized_json,decision_json,fingerprint)
        VALUES('s','p','movie','m','movie','m','c','{"name":"Heat"}','{}','{}','[5,4,null]');`);
    db.exec(migrations.migrationV37);
    expect(db.prepare('SELECT * FROM canonical_assignments ORDER BY category_id').all()).toEqual([
      { canonical_id: 'c', category_id: 'action', origin: 'rules', confidence: 80 }, { canonical_id: 'c', category_id: 'drama', origin: 'provider', confidence: 90 }]);
    // Its key is the table itself: no rowid, no separate key index.
    expect(() => db.prepare('SELECT rowid FROM canonical_assignments').all()).toThrow('no such column');
    expect(db.prepare("SELECT name FROM sqlite_master WHERE tbl_name='canonical_assignments' AND type IN('index','trigger') ORDER BY name").all().map(row => (row as { name: string }).name))
      .toEqual(['canonical_assignment_added', 'canonical_assignment_removed', 'canonical_category_contents', 'live_assignment_added', 'live_assignment_removed']);
    // The former row is filled by the next pass: no hash, so it is classified again.
    expect(db.prepare("SELECT raw_hash,name,url,country,quality,genres FROM aggregation_sources WHERE id='s'").get())
      .toEqual({ raw_hash: null, name: null, url: null, country: null, quality: null, genres: null });
    // The triggers still move the presentation clock outside a pass.
    const clock = () => (db.prepare('SELECT value FROM aggregation_presentation_clock').get() as { value: number }).value;
    const before = clock();
    db.exec("DELETE FROM canonical_assignments WHERE category_id='action'");
    expect(clock()).toBe(before + 1);
    db.close();
  });

  it('separates a copy by normalizing its provider entry again', async () => {
    const db = openSqlite(':memory:', true);
    migrate(db);
    db.exec("INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('p','p','xtream','now','now')");
    const movie = db.prepare("INSERT INTO movies(id,playlist_id,name,stream_url,release_year,genre) VALUES(?,'p',?,?,1995,'Drama')");
    const payload = db.prepare("INSERT INTO aggregation_payloads(playlist_id,kind,legacy_id,payload) VALUES('p','movie',?,?)");
    // Two copies of one film (same provider reference): grouped by the pass.
    movie.run('m1', 'FR| Heat (1995) 4K', 'https://example.org/1.mkv');
    movie.run('m2', 'EN| Heat (1995)', 'https://example.org/2.mkv');
    for (const id of ['m1', 'm2']) payload.run(id, JSON.stringify({ tmdb: '949', plot: 'A heist.' }));
    mockDatabase = sqliteConnection(db);
    const repository = new AggregationRepository();
    await repository.ensure();
    const identities = () => db.prepare("SELECT origin_id AS id,canonical_id FROM aggregation_sources WHERE origin_kind='movie' ORDER BY origin_id").all() as { id: string; canonical_id: string }[];
    const [first, second] = identities();
    expect(first!.canonical_id).toBe(second!.canonical_id);
    const source = (db.prepare("SELECT id FROM aggregation_sources WHERE origin_id='m1'").get() as { id: string }).id;
    await repository.splitSource(source);
    expect(identities().map(row => row.canonical_id)).toEqual([`canonical-split:${source}`, second!.canonical_id]);
    const split = db.prepare('SELECT kind,title,release_year,metadata_json FROM canonical_contents WHERE id=?').get(`canonical-split:${source}`) as
      { kind: string; title: string; release_year: number; metadata_json: string };
    expect(split).toMatchObject({ kind: 'movie', title: 'Heat', release_year: 1995 });
    expect(JSON.parse(split.metadata_json)).toMatchObject({ language: 'fr', quality: '4k' });
    db.close();
  });
});
