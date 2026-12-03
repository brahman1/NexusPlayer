// Exercise real SQLite queries and grouping without the Expo native runtime.
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const db = new DatabaseSync(':memory:');
const stationCount = Math.max(1200, Math.min(25000, Number(process.argv[2]) || 1200));
const totalStreams = stationCount * 2 + 1;
let catalogReads = 0;
let personalCorrections = {};
let personalRevision = 0;
const adapter = { getFirstAsync: async (sql, ...params) => db.prepare(sql).get(...params) ?? null,
runAsync: async (sql, ...params) => db.prepare(sql).run(...params), getAllAsync: async (sql, ...params) => {
  if (sql.includes('FROM channels ch')) catalogReads++;
  return db.prepare(sql).all(...params);
} };
const modules = new Map();
function load(file) {
  const filename = path.resolve(__dirname, '..', file);
  if (modules.has(filename)) return modules.get(filename);
  const exports = {};
  modules.set(filename, exports);
  const code = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  vm.runInNewContext(code, { exports, console, setTimeout, __DEV__: false, require(request) {
    if (request.includes('storage/database')) return { getDatabase: async () => adapter };
    if (request.includes('storage/catalogParental')) return {catalogParental:{allowed:()=>false}};
    if (request.includes('storage/liveCatalogPreferences')) return { liveCatalogPreferences: { read: () => personalCorrections, revision: () => personalRevision } };
    if (request.includes('catalogInvalidation')) return { subscribeCatalogInvalidation: () => () => {} };
    if (!request.startsWith('.')) throw new Error(`Unexpected dependency: ${request}`);
    return load(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(filename), `${request}.ts`)));
  } }, { filename });
  return exports;
}
(async () => {
  const migrations = load('src/storage/migrations.ts');
  for (let version = 1; version <= migrations.DATABASE_VERSION; version++) db.exec(migrations[`migrationV${version}`]);
  db.exec(`INSERT INTO playlists(id, name, source_kind, created_at, updated_at, channel_count) VALUES ('source', 'Test', 'xtream', 'now', 'now', ${totalStreams})`);
  db.exec("INSERT INTO categories(id, playlist_id, name, kind) VALUES ('sport', 'source', 'FR | SPORT', 'live')");
  const insert = db.prepare('INSERT INTO channels(id, playlist_id, category_id, name, stream_url) VALUES (?, ?, ?, ?, ?)');
  db.exec('BEGIN');
  for (let index = 0; index < stationCount; index++) {
    insert.run(`hd-${index}`, 'source', 'sport', `### FR | BEIN.SPORTS ${index} HD #`, 'https://example.test/live');
    insert.run(`fhd-${index}`, 'source', 'sport', `FR | BEIN SPORTS ${index} FHD`, 'https://example.test/live');
  }
  insert.run('uncategorized-dz', 'source', null, 'ENNAHAR.TV HD', 'https://example.test/live');
  db.exec('COMMIT');
  const { LiveCatalogRepository, clearLiveCatalogCache } = load('src/repositories/LiveCatalogRepository.ts');
  const { filterLiveCatalog } = load('src/services/liveCatalog.ts');
  const repository = new LiveCatalogRepository();
  const start = performance.now();
  const catalog = await repository.load();
  const initialMs = Math.round(performance.now() - start);
  const pageReads = catalogReads;
  assert.equal(pageReads, Math.floor(totalStreams / 1024) + 1, 'Metadata transfers must be bounded with complete keyset pagination');
  assert.equal(catalog.streamCount, totalStreams);
  assert.equal(catalog.stations.length, stationCount + 1);
  assert.equal(catalog.stations.reduce((count, station) => count + station.variants.length, 0), totalStreams);
  assert.equal(filterLiveCatalog(catalog.stations, { country: 'DZ' })[0].name, 'Ennahar TV');
  assert.equal(filterLiveCatalog(catalog.stations, { query: 'bein 1199' })[0].variants.length, 2);
  await repository.load();
  assert.equal(catalogReads, pageReads, 'Tab switches must reuse the existing index');
  db.exec("UPDATE playlists SET updated_at = 'later', last_synced_at = 'later'");
  db.exec("UPDATE channels SET name = name, language = language");
  db.exec("INSERT INTO movies(id, playlist_id, name, stream_url) VALUES ('movie', 'source', 'Film', 'https://example.test/movie')");
  assert.equal(await repository.load(), catalog, 'Unchanged syncs and VOD updates must not rebuild Live');
  assert.equal(catalogReads, pageReads);
  db.prepare('UPDATE channels SET is_favorite = 1 WHERE id = ?').run('hd-1199');
  assert.equal(filterLiveCatalog((await repository.activity(catalog)).stations, { favorites: true }).length, 1);
  assert.equal(catalogReads, pageReads, 'Favorites must not require rebuilding the catalog');
  const coldStart = performance.now();
  clearLiveCatalogCache();
  const restored = await repository.load();
  assert.equal(catalogReads, pageReads, 'A process restart must restore the persistent index without regrouping');
  assert.equal(restored.streamCount, totalStreams);
  assert.equal(filterLiveCatalog((await repository.activity(restored)).stations, { favorites: true }).length, 1);
  const restoreMs = Math.round(performance.now() - coldStart);
  const snapshot = db.prepare("SELECT payload FROM catalog_snapshots WHERE cache_key = 'live'").get().payload;
  assert.equal(snapshot.includes('example.test/live'), false, 'Playback URLs must not enter snapshots');
  db.prepare('UPDATE channels SET name = ? WHERE id = ?').run('ENNAHAR NEWS HD', 'uncategorized-dz');
  const refreshed = await repository.load();
  assert.equal(catalogReads, pageReads * 2, 'Metadata changes must invalidate the persistent snapshot');
  assert.equal(filterLiveCatalog(refreshed.stations, { query: 'Ennahar News' }).length, 1);
  clearLiveCatalogCache();
  db.prepare("UPDATE catalog_snapshots SET payload = '{broken' WHERE cache_key = 'live'").run();
  await repository.load();
  assert.equal(catalogReads, pageReads * 3, 'A damaged cache must recover from canonical data');
  clearLiveCatalogCache();
  const damaged = JSON.parse(db.prepare("SELECT payload FROM catalog_snapshots WHERE cache_key = 'live'").get().payload);
  damaged.stations[0].variants = [null];
  db.prepare('UPDATE catalog_snapshots SET payload = ?').run(JSON.stringify(damaged));
  await repository.load();
  assert.equal(catalogReads, pageReads * 4, 'Valid JSON with invalid nested data must also rebuild safely');
  personalCorrections = Object.fromEntries(['hd-1199', 'fhd-1199'].map(id => [JSON.stringify(['source', id]), { name: 'My sports channel', theme: 'sports', language: 'ar' }]));
  personalRevision++;
  const personal = await repository.load();
  assert.equal(filterLiveCatalog(personal.stations, { query: 'My sports channel' }).length, 1);
  const personalReads = catalogReads;
  db.exec("UPDATE playlists SET last_synced_at = 'refreshed again'");
  clearLiveCatalogCache();
  const personalRestored = await repository.load();
  assert.equal(filterLiveCatalog(personalRestored.stations, { query: 'My sports channel' })[0].variants.length, 2);
  assert.equal(catalogReads, personalReads, 'Personal corrections must restore from their own snapshot revision');
  assert.match(db.prepare("SELECT name FROM channels WHERE id = 'hd-1199'").get().name, /BEIN/);
  personalCorrections = {}; personalRevision++;
  assert.equal(filterLiveCatalog((await repository.load()).stations, { query: 'My sports channel' }).length, 0);
  console.log(`Live SQLite OK: ${totalStreams} streams, ${stationCount + 1} stations; uncategorized Algeria, full search, variants, cache and favorites (${Math.round(performance.now() - start)} ms).`);
  console.log(`Initial index: ${initialMs} ms (${pageReads} bounded metadata pages). Persistent restore: ${restoreMs} ms. Metadata invalidation and corrupt-snapshot recovery OK.`);
  db.close();
})().catch((error) => { console.error(error); process.exitCode = 1; });
