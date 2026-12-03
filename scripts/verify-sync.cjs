// Destructive scenarios use an isolated in-memory fixture, never a user DB.
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
let failMovieWrite = false;
const adapter = {
  getFirstAsync: async (sql, ...params) => db.prepare(sql).get(...params) ?? null,
  getAllAsync: async (sql, ...params) => db.prepare(sql).all(...params),
  runAsync: async (sql, ...params) => db.prepare(sql).run(...params),
  prepareAsync: async (sql) => {
    const statement = db.prepare(sql);
    return { executeAsync: async (...params) => {
      if (failMovieWrite && sql.startsWith('INSERT INTO movies')) throw new Error('Simulated write failure');
      return statement.run(...params);
    }, finalizeAsync: async () => {} };
  },
  withTransactionAsync: async (callback) => {
    db.exec('BEGIN');
    try { const result = await callback(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  },
  withExclusiveTransactionAsync: async callback => adapter.withTransactionAsync(() => callback(adapter)),
};
const modules = new Map();
function load(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename);
  const exports = {}; modules.set(filename, exports);
  const code = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, console, setTimeout, clearTimeout, require(request) {
    if (request.includes('storage/database')) return { getDatabase: async () => adapter };
    if (request.includes('storage/catalogParental')) return {catalogParental:{allowed:()=>false}};
    if (request.includes('storage/metadataAccess')) return {enrichMetadata:async()=>({status:'disabled'}),metadataRequestCount:()=>0};
    if (request.includes('storage/liveCatalogPreferences')) return {liveCatalogPreferences:{read:()=>({}),revision:()=>0}};
    if (request.endsWith('/i18n')) return { translate: (fr) => fr, getAppLanguage: () => 'fr' };
    if (!request.startsWith('.')) throw new Error(`Unexpected native dependency: ${request}`);
    return load(path.relative(root, path.resolve(path.dirname(filename), `${request}.ts`)));
  } }, { filename });
  return exports;
}
(async () => {
  const migrations = load('src/storage/migrations.ts');
  // Simulate an existing installation, then upgrade without replacing its DB.
  for (let version = 1; version <= 13; version++) db.exec(migrations[`migrationV${version}`]);
  const { stableId } = load('src/utils/ids.ts');
  const { storeXtreamCatalog } = load('src/repositories/XtreamImportRepository.ts');
  const { syncXtreamCatalog } = load('src/repositories/XtreamSyncRepository.ts');
  const { SQLitePlaylistRepository } = load('src/repositories/SQLitePlaylistRepository.ts');
  const catalog = { liveCategories: [{ category_id: '1', category_name: 'FR | SPORT' }], liveStreams: [{ stream_id: 1, name: 'Sport HD', category_id: '1' }, { stream_id: 2, name: 'News' }], vodCategories: [], vodStreams: [{ stream_id: 42, name: 'Movie' }, { stream_id: 42, name: 'Duplicate' }], seriesCategories: [], series: [{ series_id: 8, name: 'Series' }] };
  const movieId = stableId('movie', 'source:42');
  const channelId = stableId('channel', 'source:live:1');
  const seriesId = stableId('series', 'source:8');
  const episodeId = stableId('episode', `${seriesId}:88`);
  // Seed the old installation directly: the current connector correctly requires V15.
  db.exec("INSERT INTO playlists(id,name,source_kind,endpoint,source_fingerprint,created_at,updated_at,channel_count,sync_status) VALUES('source','Source','xtream','https://example.test','fixture-source','now','now',2,'ready')");
  const categoryId=stableId('category','source:live:1');
  db.prepare("INSERT INTO categories(id,playlist_id,name,display_name,sort_name,kind) VALUES(?,'source','FR | SPORT','Sport','Sport','live')").run(categoryId);
  db.prepare("INSERT INTO channels(id,playlist_id,category_id,name,display_name,sort_name,stream_url,tvg_name,country) VALUES(?,'source',?,'Sport HD','Sport','Sport','xtream://live/1.ts','Sport HD','FR')").run(channelId,categoryId);
  db.prepare("INSERT INTO channels(id,playlist_id,name,display_name,sort_name,stream_url,tvg_name) VALUES(?,'source','News','News','News','xtream://live/2.ts','News')").run(stableId('channel','source:live:2'));
  db.prepare("INSERT INTO movies(id,playlist_id,name,display_name,sort_name,stream_url,external_id) VALUES(?,'source','Movie','Movie','Movie','xtream://movie/42.mp4','42')").run(movieId);
  db.prepare("INSERT INTO series(id,playlist_id,name,display_name,sort_name,external_id) VALUES(?,'source','Series','Series','Series','8')").run(seriesId);
  db.prepare('UPDATE movies SET is_favorite = 1 WHERE id = ?').run(movieId);
  db.prepare('UPDATE channels SET is_favorite = 1 WHERE id = ?').run(channelId);
  db.prepare('INSERT INTO episodes(id, series_id, season_number, episode_number, name, stream_url) VALUES (?, ?, 1, 1, ?, ?)').run(episodeId, seriesId, 'Episode', 'xtream://series/88.mp4');
  const progress = db.prepare("INSERT INTO watch_progress(media_id, media_kind, position_seconds, duration_seconds, updated_at) VALUES (?, ?, 120, 1000, 'now')");
  progress.run(movieId, 'movie'); progress.run(episodeId, 'episode');
  for (let version = 14; version <= migrations.DATABASE_VERSION; version++) db.exec(migrations[`migrationV${version}`]);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM movies').get().total, 1, 'Duplicate provider IDs must not break imports');
  const episodes = new Map([[seriesId, [{ id: '88', season: 1, episode: 1, name: 'Episode', extension: 'mp4', durationSeconds: 1000 }]]]);
  const updated = { ...catalog, liveStreams: [{ stream_id: 1, name: 'Sport FHD', category_id: '1' }, { stream_id: 3, name: 'New channel' }], vodStreams: [{ stream_id: 42, name: 'Updated movie' }] };
  const report = await syncXtreamCatalog('source', updated, episodes);
  assert.equal(report.channels.added, 1); assert.equal(report.channels.removed, 1);
  assert.equal(db.prepare('SELECT is_favorite FROM channels WHERE id = ?').get(channelId).is_favorite, 1);
  assert.equal(db.prepare('SELECT is_favorite FROM movies WHERE id = ?').get(movieId).is_favorite, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM watch_progress').get().total, 2, 'Sync and schema upgrades must preserve progress');
  const revision = db.prepare('SELECT value FROM live_catalog_revision').get().value;
  await syncXtreamCatalog('source', updated, episodes);
  assert.equal(db.prepare('SELECT value FROM live_catalog_revision').get().value, revision, 'Unchanged sync must not invalidate Live');
  failMovieWrite = true;
  await assert.rejects(syncXtreamCatalog('source', { ...updated, liveStreams: [], vodStreams: [{ stream_id: 42, name: 'Do not commit' }] }, episodes), /Simulated write failure/);
  failMovieWrite = false;
  assert.equal(db.prepare('SELECT name FROM movies WHERE id = ?').get(movieId).name, 'Updated movie');
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM channels').get().total, 2, 'A failed sync must roll back all entity types');
  assert.equal(db.prepare('SELECT value FROM live_catalog_revision').get().value, revision, 'Failed sync must roll back cache invalidation too');
  await storeXtreamCatalog('other', 'Other source', 'https://example.test', 'fixture-other', { ...catalog, vodStreams: [{ stream_id: 99, name: 'Other movie' },{stream_id:99,name:'Duplicate provider ID'}] });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM movies WHERE playlist_id='other'").get().n,1);
  progress.run(stableId('movie', 'other:99'), 'movie');
  db.prepare("INSERT INTO catalog_snapshots(cache_key, revision, payload) VALUES ('live', 'one', '{}')").run();
  await new SQLitePlaylistRepository().remove('source');
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM watch_progress').get().total, 1, 'Deleting a source must remove only its progress');
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM playlists').get().total, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM catalog_snapshots').get().total, 0, 'Deleted titles must not linger in derived snapshots');
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  db.close();
  console.log('Sync SQLite OK: upgrade V13, duplicate IDs, additions/removals, favorites/progress retention, unchanged revision, atomic rollback and isolated source deletion.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
