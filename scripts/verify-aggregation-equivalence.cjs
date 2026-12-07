// Differential check: runs a reference AggregationRepository (from a git revision) and the
// working copy on identical in-memory databases, then compares every derived table after
// each step. Timestamps that depend on the wall clock are excluded.
// Usage: node scripts/verify-aggregation-equivalence.cjs [git-ref=HEAD]
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const ref = process.argv[2] ?? 'HEAD';
const target = 'src/repositories/AggregationRepository.ts';
const referenceSource = execFileSync('git', ['show', `${ref}:${target}`], { cwd: root, encoding: 'utf8' });

// `shared` runs this source on an existing database (upgrade check) instead of a fresh one.
function instance(source, shared) {
  const db = shared ?? new DatabaseSync(':memory:');
  const adapter = {
    getAllAsync: async (sql, ...a) => db.prepare(sql).all(...a),
    getFirstAsync: async (sql, ...a) => db.prepare(sql).get(...a) ?? null,
    runAsync: async (sql, ...a) => db.prepare(sql).run(...a),
    withTransactionAsync: async fn => { db.exec('BEGIN'); try { const r = await fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
  adapter.withExclusiveTransactionAsync = fn => adapter.withTransactionAsync(() => fn(adapter));
  const modules = new Map();
  const load = file => {
    const filename = path.resolve(root, file);
    if (modules.has(filename)) return modules.get(filename);
    const exports = {}; modules.set(filename, exports);
    const text = file === target && source ? source : readFileSync(filename, 'utf8');
    const code = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInNewContext(code, { exports, console, setTimeout, clearTimeout, setInterval, clearInterval, URL, AbortSignal, __DEV__: false, require(specifier) {
      // Relative imports are matched by the module they resolve to (`./database` from storage/).
      const request = specifier.startsWith('.') ? `./${path.relative(root, path.resolve(path.dirname(filename), specifier)).split(path.sep).join('/')}` : specifier;
      if (request.includes('storage/database')) return { getDatabase: async () => adapter, openBatchWriter: async () => ({ transaction: task => adapter.withTransactionAsync(() => task(adapter)), close: async () => {} }) };
      if (request.includes('storage/catalogParental')) return { catalogParental: { allowed: () => false } };
      if (request.includes('storage/metadataAccess')) return { enrichMetadata: async () => ({ status: 'disabled' }), metadataRequestCount: () => 0 };
      if (request.includes('storage/liveCatalogPreferences')) return { liveCatalogPreferences: { read: () => ({}), revision: () => 0 } };
      if (request.includes('catalogInvalidation')) return { invalidateCatalogData() {} };
      // A React hook lives beside the flag: the screens' part is not needed here.
      if (request.includes('storage/preferences')) return { preferences: { getPreferredLanguages: () => [] } };
      if (request.includes('services/catalogOrganizing')) return { catalogOrganizing: { get: () => false, set() {}, subscribe: () => () => undefined } };
      if (request.endsWith('/i18n')) return { translate: fr => fr, getAppLanguage: () => 'fr' };
      if (!request.startsWith('.')) throw new Error(`Unmocked dependency: ${request}`);
      return load(path.relative(root, path.resolve(path.dirname(filename), specifier + '.ts')));
    } }, { filename });
    return exports;
  };
  const migrations = load('src/storage/migrations.ts');
  if (shared) return { db, repository: new (load(target).AggregationRepository)() };
  for (let v = 1; v <= migrations.DATABASE_VERSION; v++) db.exec(migrations[`migrationV${v}`]);
  db.exec('PRAGMA foreign_keys=ON');
  return { db, repository: new (load(target).AggregationRepository)() };
}

const tables = {
  canonical_contents: 'id,kind,title,search_key,release_year,parent_id,season_number,episode_number,episode_end,metadata_json,status,adult',
  aggregation_sources: 'id,playlist_id,origin_kind,origin_id,legacy_kind,legacy_id,provider_id,canonical_id,available,priority,raw_json,normalized_json,decision_json,length(fingerprint)>0 AS fingerprinted',
  canonical_assignments: 'canonical_id,category_id,origin,confidence',
  canonical_user_state: 'canonical_id,is_favorite,position,duration,progress_updated_at IS NOT NULL AS has_progress',
  canonical_overrides: '*', aggregation_materialized: '*', movies: 'id,playlist_id,name,display_name,sort_name,stream_url,release_year,is_favorite',
  series: 'id,playlist_id,name,display_name,sort_name', episodes: 'id,series_id,season_number,episode_number,name,stream_url', watch_progress: 'media_id,media_kind,position_seconds,duration_seconds',
};
// Normalization traces now keep rule names only: titles in older traces are ignored.
const ruleNames = json => { const value = JSON.parse(json); if (Array.isArray(value?.trace)) value.trace = value.trace.map(step => ({ rule: step.rule })); return JSON.stringify(value); };
const comparable = row => { for (const column of ['metadata_json', 'normalized_json']) if (typeof row[column] === 'string') row[column] = ruleNames(row[column]); return row; };
// In the order written too: an identity's genres follow the order SQLite reads its copies back.
const ordered = { canonical_assignments: 'canonical_id,category_id,origin,confidence' };
const dump = db => ({
  ...Object.fromEntries(Object.entries(tables).map(([t, c]) => [t, db.prepare(`SELECT ${c} FROM ${t}`).all().map(r => JSON.stringify(comparable(r))).sort()])),
  ...Object.fromEntries(Object.entries(ordered).map(([t, c]) => [`${t} by rowid`, db.prepare(`SELECT ${c} FROM ${t} ORDER BY rowid`).all().map(r => JSON.stringify(r))])),
});

// Small dictionary on purpose: many identical titles exceed the 8-candidate lookup limit.
let seed = 7; const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = list => list[Math.floor(rand() * list.length)];
const words = ['Night', 'Star', 'River', 'Shadow', 'Ocean', 'Empire'];
const q = s => `'${String(s).replace(/'/g, "''")}'`;
// Reviewed directory names: quality variants of one national edition merge automatically.
const known = ['TF1', 'TMC', 'M6', 'W9', 'Gulli', 'LCI', 'CNEWS', 'BBC News', 'BBC One', 'beIN Sports 1', 'beIN Sports 2', 'Canal+ Sport', 'Nat Geo'];
function syntheticSql(playlist, offset, count, m3u = false) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    const title = `${pick(words)} ${pick(words)}`, id = offset + i;
    if (m3u) {
      // M3U channels whose names are films or episodes are materialized into VOD rows.
      const name = i % 2 ? `${title}.S0${1 + (i % 2)}E0${1 + (i % 5)}.FRENCH` : `${title}.${2000 + (i % 4)}.MULTI.1080p`;
      rows.push(`INSERT INTO channels(id,playlist_id,name,stream_url) VALUES(${q(`${playlist}-m3u${id}`)},${q(playlist)},${q(name)},${q(`https://example.org/m3u/${id}.mp4`)})`);
      continue;
    }
    if (i % 4 === 0) rows.push(`INSERT INTO channels(id,playlist_id,name,stream_url,tvg_id,language,country) VALUES(${q(`${playlist}-ch${id}`)},${q(playlist)},${q(`${pick(['FR', 'FR', 'UK', 'AR'])} | ${rand() < 0.5 ? pick(known) : title} ${pick(['HD', 'FHD', 'SD', ''])}`)},${q(`https://example.org/live/${id}`)},${rand() < 0.2 ? q(`guide-${pick(known)}-${i % 2}`) : 'NULL'},'fr','FR')`);
    else if (i % 4 === 1) rows.push(`INSERT INTO movies(id,playlist_id,name,stream_url,release_year,genre,is_favorite) VALUES(${q(`${playlist}-mv${id}`)},${q(playlist)},${q(`${title} (${2000 + (i % 4)})`)},${q(`https://example.org/movie/${id}.mp4`)},${2000 + (i % 4)},${q(pick(['Action', 'Drama', 'Comedy', '']))},${i % 50 === 1 ? 1 : 0})`);
    else if (i % 4 === 2) rows.push(`INSERT INTO series(id,playlist_id,name,release_year,genre) VALUES(${q(`${playlist}-sr${id}`)},${q(playlist)},${q(title)},${2010 + (i % 3)},${q(pick(['Drama', 'Kids', '']))})`);
    else rows.push(`INSERT INTO episodes(id,series_id,season_number,episode_number,name,stream_url) VALUES(${q(`${playlist}-ep${id}`)},${q(`${playlist}-sr${id - 1}`)},${1 + (i % 2)},${1 + (i % 6)},${q(`Episode ${i}`)},${q(`xtream://series/${id}.mp4`)})`);
    if (i % 97 === 5) rows.push(`INSERT OR REPLACE INTO watch_progress VALUES(${q(`${playlist}-mv${id - 4}`)},'movie',${i},5400,'2026-11-0${1 + (i % 8)}T00:00:00Z')`);
  }
  return rows.join(';');
}

// Copies of a few titles in many genre folders, spread over several pages (512 rows each): an identity's
// genres are the union of its copies' genres, rewritten at every new copy, from the provider's genre
// (origin provider) or the folder's name (origin folder); `other` goes once a real genre is known.
function genreFoldersSql(playlist, count) {
  const folders = ['FR | ACTION', 'FR | COMEDIE', 'EN | HORROR', 'VOD | DRAME', 'KIDS | ANIMATION', 'AR | THRILLER', 'FR | NOUVEAUTES', 'VOD 4K',
    'FR | SCIENCE FICTION', 'DOCUMENTAIRES', 'FR | ROMANCE', 'MULTI | FAMILLE'];
  const titles = ['Night Fury', 'Silent River', 'Golden Empire', 'Shadow Ocean', 'Iron Garden', 'Last Harbor', 'Crimson Sky', 'Paper Moon',
    'Broken Arrow', 'Winter Light', 'Blue Canyon', 'Lost Signal', 'Wild Pearl', 'Dark Meadow', 'Cold Summit', 'Glass Tower', 'Red Desert', 'Quiet Storm', 'Hidden Bay', 'Stone Bridge'];
  const genres = ['Action, Drame', 'Comédie', 'Horreur', ''];
  const rows = folders.map((name, i) => `INSERT INTO categories(id,playlist_id,name,kind) VALUES(${q(`${playlist}-g${i}`)},${q(playlist)},${q(name)},'movie')`);
  for (let i = 0; i < count; i++) {
    const year = 2010 + (i % 20) % 3, genre = i % 3 === 0 ? q(genres[i % 4]) : 'NULL';
    const id = `${playlist}-m${String(i).padStart(4, '0')}`;
    rows.push(`INSERT INTO movies(id,playlist_id,category_id,name,stream_url,release_year,genre) VALUES(${q(id)},${q(playlist)},${q(`${playlist}-g${(i * 7) % folders.length}`)},${q(`${titles[i % titles.length]} (${year})`)},${q(`https://example.org/${playlist}/${i}.mp4`)},${year},${genre})`);
    // The provider's reference merges the copies (one copy in five has none).
    if (i % 5 !== 4) rows.push(`INSERT INTO aggregation_payloads(playlist_id,kind,legacy_id,payload) VALUES(${q(playlist)},'movie',${q(id)},${q(JSON.stringify({ tmdb: String(1000 + (i % titles.length)) }))})`);
  }
  return rows.join(';');
}

const steps = [
  ['base fixtures', `INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('a','Source A','xtream','now','now'),('b','Source B','m3u-url','now','now'),('c','Source C','xtream','now','now');
    INSERT INTO movies(id,playlist_id,name,stream_url,release_year,is_favorite) VALUES('dune84','a','Dune (1984)','xtream://movie/1.mp4',1984,1),('dune21','a','Dune (2021)','xtream://movie/2.mp4',2021,0);
    INSERT INTO watch_progress VALUES('dune84','movie',500,7200,'2026-11-06T00:00:00Z');
    INSERT INTO categories(id,playlist_id,name,kind) VALUES('films','b','FR | FILMS ACTION 4K','live');
    INSERT INTO channels(id,playlist_id,category_id,name,stream_url) VALUES('oppenheimer','b','films','Oppenheimer.2023.MULTI.2160p','https://private.example/movie/42.mp4'),
      ('bb1','b',NULL,'Breaking.Bad.S01E01.FRENCH','https://private.example/series/1.mp4'),('bb2','b',NULL,'Breaking.Bad.S01E02.FRENCH','https://private.example/series/2.mp4'),('bb3','b',NULL,'Breaking.Bad.S02E01.FRENCH','https://private.example/series/3.mp4');
    INSERT INTO channels(id,playlist_id,name,stream_url,language,country) VALUES('tf1hd','b','FR | TF1 HD','https://example.org/1','fr','FR'),('tf1fhd','b','FR | TF1 FHD','https://example.org/2','fr','FR'),('beinarhd','b','AR | beIN Sports 1 HD','https://example.org/3','ar',NULL),('beinar','b','AR | beIN Sports 1','https://example.org/4','ar',NULL),('beinfr','b','FR | beIN Sports 1','https://example.org/5','fr','FR');
    INSERT INTO channels(id,playlist_id,name,stream_url,tvg_id,country,language) VALUES('bbc-a','b','BBC News HD','https://example.org/bbca','guide-a','GB','en'),('bbc-b','b','BBC News FHD','https://example.org/bbcb','guide-b','GB','en');
    INSERT INTO series(id,playlist_id,name) VALUES('series-copy','a','Breaking Bad');
    INSERT INTO episodes(id,series_id,season_number,episode_number,name,stream_url) VALUES('copy2','series-copy',1,2,'Episode 2','xtream://series/2.mp4'),('copy3','series-copy',2,1,'Episode 3','xtream://series/3.mp4')`],
  ['synthetic duplicates A', syntheticSql('a', 0, 900)],
  ['synthetic duplicates C', syntheticSql('c', 5000, 900)],
  ['synthetic M3U films and episodes', syntheticSql('b', 9000, 300, true)],
  ['user state', null, async (repository, db) => {
    const movie = db.prepare("SELECT id FROM movies WHERE playlist_id='c' ORDER BY id LIMIT 1").get().id;
    await repository.favorite('movie', movie, true);
    await repository.progress('movie', movie, 300, 6000);
    await repository.override('movie', 'dune21', { title: 'My Dune', genres: ['action', 'drama'] });
    db.exec("UPDATE movies SET name='Dune UHD (1984)' WHERE id='dune84'; UPDATE aggregation_clock SET value=value+1");
  }],
  ['renames and removals', "UPDATE movies SET name=name||' Remastered' WHERE id IN(SELECT id FROM movies WHERE playlist_id='a' ORDER BY id LIMIT 40); DELETE FROM channels WHERE id IN('bbc-a','bb1'); DELETE FROM movies WHERE id IN(SELECT id FROM movies WHERE playlist_id='c' ORDER BY id LIMIT 25)"],
  ['copies in many genre folders', `INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('e','Source E','xtream','now','now');${genreFoldersSql('e', 1400)}`],
  ['genres of some copies changed', "UPDATE movies SET genre='Western' WHERE playlist_id='e' AND id<'e-m0150'; UPDATE movies SET category_id='e-g6' WHERE playlist_id='e' AND id>'e-m1300'"],
  // Its copies share source E's references: they join identities of an earlier pass, whose genres stay in SQLite.
  ['copies joining titles of an earlier pass', `INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('f','Source F','xtream','now','now');${genreFoldersSql('f', 40)};
    UPDATE movies SET category_id='f-g0',genre=NULL WHERE playlist_id='f'`],
  ['new source with copies', `INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('d','Source D','xtream','now','now');
    INSERT INTO movies(id,playlist_id,name,stream_url,release_year,genre) SELECT 'd-'||id,'d',name,'https://example.org/d/'||id,release_year,genre FROM movies WHERE playlist_id='a' ORDER BY id LIMIT 300`],
];

(async () => {
  const reference = instance(referenceSource), current = instance(null);
  for (const [name, sql, action] of steps) {
    const metrics = [];
    for (const side of [reference, current]) {
      if (sql) side.db.exec(sql);
      if (action) await action(side.repository, side.db);
      const clock = () => side.db.prepare('SELECT value FROM aggregation_presentation_clock').get().value;
      const before = clock();
      const { processed, unchanged, created, merged, proposed } = await side.repository.ensure();
      // Clock values may differ (one bump per batch instead of per row); whether screens refresh must not.
      metrics.push({ processed, unchanged, created, merged, proposed, presentationChanged: clock() > before });
    }
    // Fingerprint formats may differ; which sources are reprocessed must not.
    try { assert.deepEqual(metrics[1], metrics[0]); }
    catch { console.error(JSON.stringify({ step: name, reference: metrics[0], current: metrics[1] })); process.exit(1); }
    const [left, right] = [dump(reference.db), dump(current.db)];
    for (const table of Object.keys(left)) {
      try { assert.deepEqual(right[table], left[table]); }
      catch { const missing = left[table].filter(r => !right[table].includes(r)).slice(0, 3), extra = right[table].filter(r => !left[table].includes(r)).slice(0, 3);
        console.error(JSON.stringify({ step: name, table, reference: left[table].length, current: right[table].length, missing, extra }, null, 1)); process.exit(1); }
    }
    console.log(`${name}: identical (${left.canonical_contents.length} identities, ${left.aggregation_sources.length} sources, ${left.canonical_assignments.length} assignments)`);
  }
  // Upgrade: rows written by the reference must still be recognized as unchanged.
  const before = dump(reference.db), upgraded = instance(null, reference.db);
  reference.db.exec('UPDATE aggregation_clock SET value=value+1');
  const upgrade = await upgraded.repository.ensure();
  assert.equal(upgrade.processed, 0, `upgrade reprocessed ${upgrade.processed} sources`);
  assert.deepEqual(dump(reference.db), before);
  console.log(`upgrade from ${ref}: ${upgrade.unchanged} sources unchanged, none reprocessed`);
  console.log(`Aggregation equivalence OK against ${ref}.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
