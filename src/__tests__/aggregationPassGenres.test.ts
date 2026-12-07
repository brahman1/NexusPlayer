import { migrate, openSqlite, sqliteConnection, type Sqlite } from '../testSupport/sqliteConnection';

type Repository = typeof import('../repositories/AggregationRepository');

let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

const folders = ['FR | ACTION', 'FR | COMEDIE', 'EN | HORROR', 'VOD | DRAME', 'KIDS | ANIMATION', 'AR | THRILLER', 'FR | NOUVEAUTES', 'VOD 4K'];
const titles = ['Night Fury', 'Silent River', 'Golden Empire', 'Shadow Ocean', 'Iron Garden', 'Last Harbor', 'Crimson Sky', 'Paper Moon', 'Broken Arrow', 'Winter Light'];
const genres = ['Action, Drame', 'Comédie', 'Horreur', ''];

/** Copies of a few films in many genre folders, over three pages of 512: identities gain copies from page to page. */
function catalog(db: Sqlite) {
  db.exec("INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('p','p','xtream','now','now')");
  folders.forEach((name, i) => db.prepare("INSERT INTO categories(id,playlist_id,name,kind) VALUES(?,'p',?,'movie')").run(`g${i}`, name));
  const movie = db.prepare("INSERT INTO movies(id,playlist_id,category_id,name,stream_url,release_year,genre) VALUES(?,'p',?,?,?,?,?)");
  const payload = db.prepare("INSERT INTO aggregation_payloads(playlist_id,kind,legacy_id,payload) VALUES('p','movie',?,?)");
  for (let i = 0; i < 1300; i++) {
    const id = `m${String(i).padStart(4, '0')}`, year = 2010 + (i % 3);
    movie.run(id, `g${(i * 3) % folders.length}`, `${titles[i % titles.length]} (${year})`, `https://example.org/${i}.mp4`, year, i % 3 === 0 ? genres[i % 4] : null);
    // The provider's reference merges the copies; one copy in five has none.
    if (i % 5 !== 4) payload.run(id, JSON.stringify({ tmdb: String(1000 + (i % titles.length)) }));
  }
}

/**
 * Classifies the catalog with a fresh module (its pass state is module-wide), genres from memory or read from
 * SQLite. `prefer`: a copy the user prefers once its page is written, while the pass goes on.
 */
async function classify(fromMemory: boolean, prefer?: string) {
  const db = openSqlite(':memory:', true);
  migrate(db);
  catalog(db);
  let sourceReads = 0;
  const connection = sqliteConnection(db);
  let repository!: Repository;
  let preferred = false;
  mockDatabase = { ...connection, runAsync: (sql: string, ...params: unknown[]) => {
    if (sql.includes("json_each(s.normalized_json,'$.genres')")) sourceReads++;
    return connection.runAsync(sql, ...params);
  }, withTransactionAsync: async (task: () => Promise<void>) => {
    await connection.withTransactionAsync(task);
    const copy = prefer && !preferred ? db.prepare('SELECT id FROM aggregation_sources WHERE legacy_id=?').get(prefer) as { id: string } | undefined : undefined;
    if (copy) { preferred = true; await new repository.AggregationRepository().prioritize(copy.id); }
  } };
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    repository = require('../repositories/AggregationRepository') as Repository;
  });
  if (!fromMemory) jest.spyOn(repository.PassGenres.prototype, 'of').mockReturnValue(null);
  await new repository.AggregationRepository().ensure();
  const rows = db.prepare('SELECT rowid AS rid,canonical_id,category_id,origin,confidence FROM canonical_assignments ORDER BY rowid').all();
  const most = (db.prepare('SELECT MAX(n) AS n FROM (SELECT COUNT(*) AS n FROM canonical_assignments GROUP BY canonical_id)').get() as { n: number }).n;
  const merged = (db.prepare('SELECT COUNT(DISTINCT canonical_id) AS n FROM aggregation_sources').get() as { n: number }).n;
  db.close();
  return { rows, sourceReads, most, merged, preferred };
}

describe('genres of the titles a pass creates', () => {
  afterEach(() => jest.restoreAllMocks());

  it('are written from memory, as SQLite reads them back from every copy', async () => {
    const read = await classify(false), remembered = await classify(true);
    // Merged copies with several genres each: the union is what is being checked.
    expect(read.merged).toBeLessThan(1300 / 4);
    expect(read.most).toBeGreaterThanOrEqual(3);
    expect(read.sourceReads).toBeGreaterThan(0);
    expect(remembered.sourceReads).toBe(0);
    // Same rows, same order (rowids).
    expect(remembered.rows).toEqual(read.rows);
  });

  it('are read from SQLite again once the user prefers a copy during the pass', async () => {
    // m0000's identity gains copies on the next pages; SQLite reads the preferred copy last.
    const read = await classify(false, 'm0000'), remembered = await classify(true, 'm0000');
    expect([read.preferred, remembered.preferred]).toEqual([true, true]);
    expect(remembered.sourceReads).toBeGreaterThan(0);
    expect(remembered.rows).toEqual(read.rows);
  });

  it('leave an identity to SQLite once one of its sources is not in memory', async () => {
    const { PassGenres } = jest.requireActual<Repository>('../repositories/AggregationRepository');
    const pass = new PassGenres();
    pass.create('a');
    pass.add('a', ['drama', 'action']);
    pass.add('a', ['action', 'comedy']);
    expect([...pass.of('a')!]).toEqual(['drama', 'action', 'comedy']);
    // Not created by this pass: its older sources are only in SQLite.
    pass.add('b', ['drama']);
    expect(pass.of('b')).toBeNull();
    pass.create('c');
    expect([...pass.of('c')!]).toEqual([]);
    pass.leave('a');
    pass.add('a', ['drama']);
    expect(pass.of('a')).toBeNull();
    // json_each reads other JSON values as other SQL types.
    pass.create('d');
    pass.add('d', ['drama', 7]);
    expect(pass.of('d')).toBeNull();
  });
});
