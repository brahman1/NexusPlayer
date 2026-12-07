import { buildSearchIndex, facetTerm, indexProgrammeTitles, indexTerms, markSearchIndexStale, pruneProgrammeTitles, refreshSearchTerms, searchIndexReady, searchProgrammes, searchWords, termRanges } from '../repositories/searchIndex';
import { migrationV21, migrationV22, migrationV23, migrationV36 } from '../storage/migrations';

type Sqlite = { exec(sql: string): void; prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): unknown } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite };

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE canonical_contents(id TEXT PRIMARY KEY, title TEXT NOT NULL, search_key TEXT NOT NULL);
    CREATE TABLE aggregation_sources(id TEXT PRIMARY KEY, canonical_id TEXT NOT NULL, raw_json TEXT NOT NULL, normalized_json TEXT);
    CREATE TABLE canonical_assignments(canonical_id TEXT NOT NULL, category_id TEXT NOT NULL, origin TEXT NOT NULL, confidence INTEGER NOT NULL);
    CREATE TABLE epg_programmes(id TEXT PRIMARY KEY, title TEXT NOT NULL, channel_tvg_id TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL);`);
  db.exec(migrationV21);
  db.exec(migrationV22);
  db.exec(migrationV23);
  db.exec(migrationV36);
  const store = {
    getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params),
    getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) ?? null,
    runAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params),
    execAsync: async (sql: string) => db.exec(sql),
  };
  return { db, store: store as unknown as Parameters<typeof refreshSearchTerms>[0] };
}
const words = (db: Sqlite, id: string) => (db.prepare('SELECT term FROM search_terms WHERE canonical_id=? ORDER BY term').all(id) as { term: string }[]).map(row => row.term);
const matching = (db: Sqlite, query: string) => {
  const ranges = termRanges(query);
  return (db.prepare(ranges.map(range => `SELECT canonical_id FROM search_terms WHERE ${range.sql}`).join(' INTERSECT ') + ' ORDER BY 1')
    .all(...ranges.flatMap(range => range.params)) as { canonical_id: string }[]).map(row => row.canonical_id);
};

describe('catalog word index', () => {
  it('folds accents, case and Arabic hamza forms, splitting on punctuation', () => {
    expect(searchWords('FR| Élite: Saison 2 — VOSTFR')).toEqual(['fr', 'elite', 'saison', '2', 'vostfr']);
    expect(searchWords('Spider-Man')).toEqual(['spider', 'man']);
    expect(searchWords('أحمد')).toEqual(searchWords('احمد'));
    expect(indexTerms(['Le Parrain', 'FR - Le Parrain (1972)', null])).toEqual(['le', 'parrain', 'fr', '1972']);
  });

  it('matches typed words as word starts, one letter as a whole word', () => {
    expect(termRanges('casa pap')).toEqual([
      { sql: 'term>=? AND term<?', params: ['casa', 'casb'] },
      { sql: 'term>=? AND term<?', params: ['pap', 'paq'] },
    ]);
    expect(termRanges('a')).toEqual([{ sql: 'term=?', params: ['a'] }]);
    expect(termRanges('  -- ')).toEqual([]);
  });

  it('finds identities by their title or any source name and follows source moves', async () => {
    const { db, store } = database();
    db.exec(`INSERT INTO canonical_contents VALUES('c1','La Casa de Papel','la casa de papel'),('c2','Money Heist Documentary','money heist documentary');
      INSERT INTO aggregation_sources(id,canonical_id,raw_json) VALUES('s1','c1','{"name":"ES| La Casa de Papel"}'),('s2','c1','{"name":"EN - Money Heist"}'),('s3','c2','{"name":"Money Heist: The Phenomenon"}');`);
    await refreshSearchTerms(store, ['c1', 'c2']);
    expect(matching(db, 'casa papel')).toEqual(['c1']);
    expect(matching(db, 'money hei')).toEqual(['c1', 'c2']);
    expect(matching(db, 'phenom')).toEqual(['c2']);

    // The English copy leaves c1: only its words change; a vanished identity loses all of them.
    db.exec(`UPDATE aggregation_sources SET canonical_id='c2' WHERE id='s2'; DELETE FROM canonical_contents WHERE id='c1';`);
    await refreshSearchTerms(store, ['c1', 'c2']);
    expect(words(db, 'c1')).toEqual([]);
    expect(matching(db, 'money heist')).toEqual(['c2']);
    expect(words(db, 'c2')).toEqual(['documentary', 'en', 'heist', 'money', 'phenomenon', 'the']);

    // A renamed identity moves in title order: every word follows its new title key.
    db.exec(`UPDATE canonical_contents SET title='Heist Story', search_key='heist story' WHERE id='c2';`);
    await refreshSearchTerms(store, ['c2']);
    expect(db.prepare("SELECT DISTINCT search_key FROM search_terms WHERE canonical_id='c2'").all()).toEqual([{ search_key: 'heist story' }]);
    expect(words(db, 'c2')).toEqual(['en', 'heist', 'money', 'phenomenon', 'story', 'the']);
  });

  it('stores categories and the language, country and quality of every source as words typing cannot produce', async () => {
    const { db, store } = database();
    db.exec(`INSERT INTO canonical_contents VALUES('c1','beIN Sports 1','bein sports 1'),('c2','Canal+ Sport','canal sport');
      INSERT INTO aggregation_sources VALUES('s1','c1','{"name":"AR| beIN Sports 1 4K"}','{"language":"ar","country":"QA","quality":"4K"}'),
        ('s2','c1','{"name":"FR| beIN Sports 1"}','{"language":"fr","quality":"FHD"}'),('s3','c2','{"name":"Canal+ Sport"}','{}');
      INSERT INTO canonical_assignments VALUES('c1','sports','rules',80),('c1','sports','provider',90),('c1','platform:bein','rules',80);`);
    await refreshSearchTerms(store, ['c1', 'c2']);
    expect(facetTerm('quality', 'Full HD')).toBe('~quality:full_hd');
    expect(words(db, 'c1').filter(term => term.startsWith('~'))).toEqual(['~category:platform:bein', '~category:sports', '~country:qa', '~language:ar', '~language:fr', '~quality:4k', '~quality:fhd']);
    expect(words(db, 'c2').filter(term => term.startsWith('~'))).toEqual([]);
    // A typed word never reaches them.
    expect(matching(db, 'language')).toEqual([]);

    // The Arabic copy leaves: its values go with it.
    db.exec("UPDATE aggregation_sources SET canonical_id='c2' WHERE id='s1'");
    await refreshSearchTerms(store, ['c1', 'c2']);
    expect(words(db, 'c1').filter(term => term.startsWith('~'))).toEqual(['~category:platform:bein', '~category:sports', '~language:fr', '~quality:fhd']);
    expect(words(db, 'c2').filter(term => term.startsWith('~'))).toEqual(['~country:qa', '~language:ar', '~quality:4k']);
  });

  it('rebuilds the whole index with the words identity-by-identity updates give', async () => {
    const catalog = `INSERT INTO canonical_contents VALUES('c1','Élite','elite'),('c2','الحب الأول','الحب الاول'),('c3','é 2 Ω','e 2 ω'),('c4','名探偵コナン','名探偵コナン'),('c5','24','24');
      INSERT INTO aggregation_sources VALUES('s1','c1','{"name":"ES| Élite 4K"}','{"language":"es","quality":"4K"}'),('s2','c2','{"name":"AR| الحب الأول"}','{"language":"ar","country":"EG"}'),
        ('s3','c3','{"name":"é"}','{}'),('s4','c4','{"name":"JP| Detective Conan"}','{"language":"ja"}'),('s5','c5','{"name":"24 (2001)"}','{}');
      INSERT INTO canonical_assignments VALUES('c1','drama','provider',90),('c2','romance','rules',80),('c5','action','folder',60);`;
    const updated = database(), rebuilt = database();
    updated.db.exec(catalog); rebuilt.db.exec(catalog);
    await refreshSearchTerms(updated.store, ['c1', 'c2', 'c3', 'c4', 'c5']);
    // Words of a former catalog go: the rebuild starts from nothing.
    rebuilt.db.exec("INSERT INTO search_terms VALUES('stale','x','gone'); INSERT INTO search_documents VALUES('gone','x','stale')");
    await markSearchIndexStale(rebuilt.store, false);
    expect(await buildSearchIndex(rebuilt.store, task => task(rebuilt.store), async () => {})).toMatchObject({ identities: 5, attempts: 1 });
    const rows = (db: Sqlite, table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY 1,2,3`).all();
    expect(rows(rebuilt.db, 'search_terms')).toEqual(rows(updated.db, 'search_terms'));
    expect(rows(rebuilt.db, 'search_documents')).toEqual(rows(updated.db, 'search_documents'));
    expect(matching(rebuilt.db, 'الحب')).toEqual(['c2']);
    expect(rebuilt.db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'search_%' ORDER BY name").all()).toEqual(
      [{ name: 'search_documents' }, { name: 'search_index_state' }, { name: 'search_terms' }]);
    expect(rebuilt.db.prepare('SELECT ready,rebuild FROM search_index_state').get()).toEqual({ ready: 1, rebuild: 0 });
    // Nothing owed any more.
    expect(await buildSearchIndex(rebuilt.store, task => task(rebuilt.store), async () => {})).toBeNull();
  });

  it('leaves an unreadable index to its rebuild, then brings identities changed meanwhile in line', async () => {
    const { db, store } = database();
    db.exec(`INSERT INTO canonical_contents VALUES('c1','La Casa de Papel','la casa de papel');
      INSERT INTO aggregation_sources(id,canonical_id,raw_json) VALUES('s1','c1','{"name":"La Casa de Papel"}');`);
    await markSearchIndexStale(store, false);
    await refreshSearchTerms(store, ['c1']);
    expect(words(db, 'c1')).toEqual([]);
    // Another connection still answering ready=1 before the stale mark commits does not make it readable.
    db.exec('UPDATE search_index_state SET ready=1');
    expect(await searchIndexReady(store)).toBe(false);
    // Movie details keep arriving during the rebuild, each one touching an identity: it still ends, and
    // keeps the last title.
    let pauses = 0;
    const build = await buildSearchIndex(store, task => task(store), async () => {
      pauses++;
      db.exec(`UPDATE canonical_contents SET title='Money Heist ${pauses}', search_key='money heist ${pauses}' WHERE id='c1'`);
      await refreshSearchTerms(store, ['c1']);
    });
    expect(build).toMatchObject({ attempts: 1, replayed: 1 });
    expect(words(db, 'c1')).toEqual(['2', 'casa', 'de', 'heist', 'la', 'money', 'papel']);
    expect(db.prepare("SELECT DISTINCT search_key FROM search_terms WHERE canonical_id='c1'").all()).toEqual([{ search_key: 'money heist 2' }]);
    expect(await searchIndexReady(store)).toBe(true);
  });

  it('keeps the former index readable during a rebuild and replaces it at once', async () => {
    const { db, store } = database();
    db.exec(`INSERT INTO canonical_contents VALUES('c1','La Casa de Papel','la casa de papel'),('c2','Narcos','narcos');
      INSERT INTO aggregation_sources(id,canonical_id,raw_json) VALUES('s1','c1','{"name":"La Casa de Papel"}'),('s2','c2','{"name":"Narcos"}');`);
    await refreshSearchTerms(store, ['c1', 'c2']);
    // A large pass renames c1 and adds c3 without touching the index, then a source removal deletes c2.
    db.exec(`UPDATE canonical_contents SET title='Money Heist', search_key='money heist' WHERE id='c1';
      INSERT INTO canonical_contents VALUES('c3','Dark','dark'); INSERT INTO aggregation_sources(id,canonical_id,raw_json) VALUES('s3','c3','{"name":"Dark"}');`);
    await markSearchIndexStale(store, true);
    expect(await searchIndexReady(store)).toBe(true);
    const seen: string[][] = [];
    await buildSearchIndex(store, task => task(store), async () => {
      seen.push(matching(db, 'casa'), matching(db, 'dark'));
      if (seen.length === 2) db.exec("DELETE FROM aggregation_sources WHERE canonical_id='c2'; DELETE FROM canonical_contents WHERE id='c2'; DELETE FROM search_documents WHERE canonical_id='c2'");
    });
    // Searches read the former words until the new index replaces them.
    expect(seen.slice(0, 2)).toEqual([['c1'], []]);
    expect(matching(db, 'heist')).toEqual(['c1']);
    expect(matching(db, 'dark')).toEqual(['c3']);
    // Staged before its removal, c2 is left out of the new index.
    expect(matching(db, 'narcos')).toEqual([]);
    expect(db.prepare("SELECT canonical_id FROM search_documents ORDER BY 1").all()).toEqual([{ canonical_id: 'c1' }, { canonical_id: 'c3' }]);
    expect(db.prepare('SELECT ready,rebuild FROM search_index_state').get()).toEqual({ ready: 1, rebuild: 0 });
  });

  it('finds guide programmes by title words and forgets titles no longer broadcast', async () => {
    const { db, store } = database();
    db.exec(`INSERT INTO epg_programmes VALUES('p1','Le Journal de 20h','tf1','2026-12-04T20:00','2026-12-04T20:40'),('p2','Journal télévisé','fr2','2026-12-04T19:00','2026-12-04T19:30'),
      ('p3','Météo','tf1','2026-12-04T20:40','2026-12-04T20:45');`);
    await indexProgrammeTitles(store, ['Le Journal de 20h', 'Journal télévisé', 'Météo']);
    expect((await searchProgrammes(store, 'journ', '2026-12-04T18:00')).map(row => row.id)).toEqual(['p2', 'p1']);
    expect((await searchProgrammes(store, 'meteo', '2026-12-04T18:00')).map(row => row.subtitle)).toEqual(['tf1']);
    db.exec("DELETE FROM epg_programmes WHERE id='p3'");
    await pruneProgrammeTitles(store);
    expect(db.prepare("SELECT COUNT(*) AS n FROM epg_title_terms WHERE title='Météo'").get()).toEqual({ n: 0 });
  });

  it('leaves out ended programmes, puts the one on air first and each show once per channel', async () => {
    const { db, store } = database();
    db.exec(`INSERT INTO epg_programmes VALUES('old','Ligue 1 : PSG - OM','bein1','2026-12-06T15:00','2026-12-06T17:00'),
      ('next','Ligue 1 : PSG - OM','bein1','2026-12-07T15:00','2026-12-07T17:00'),('soon','Ligue 1 : PSG - OM','canal','2026-12-06T21:00','2026-12-06T23:00'),
      ('live','Ligue 1 : Lens - Nice','bein2','2026-12-06T19:00','2026-12-06T21:00'),('again','Ligue 1 : PSG - OM','canal','2026-12-07T21:00','2026-12-07T23:00');`);
    await indexProgrammeTitles(store, ['Ligue 1 : PSG - OM', 'Ligue 1 : Lens - Nice']);
    expect((await searchProgrammes(store, 'ligue 1', '2026-12-06T20:00')).map(row => row.id)).toEqual(['live', 'soon', 'next']);
    expect(await searchProgrammes(store, 'psg', '2026-12-06T20:00')).toEqual([
      { id: 'soon', title: 'Ligue 1 : PSG - OM', subtitle: 'canal', startsAt: '2026-12-06T21:00', endsAt: '2026-12-06T23:00' },
      { id: 'next', title: 'Ligue 1 : PSG - OM', subtitle: 'bein1', startsAt: '2026-12-07T15:00', endsAt: '2026-12-07T17:00' }]);
  });
});
