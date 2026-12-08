// Differential check of the Rust Xtream import (Android) against the TypeScript one (iOS, web, tests):
// the same lists, as a server sends them, go through `fetchXtreamSection` + `XtreamImportRepository` in
// one database and through the core's `XtreamSectionReader` + `store_xtream_section` in another; every
// row written must be the same, cell for cell and type for type. Then a refresh with lists changed
// (entries gone, renamed, added; categories renamed; details read since) goes through
// `syncXtreamCatalog` and the core's `refresh_xtream_catalog`: same rows again, and the same report.
// Usage: node scripts/verify-core-xtream.cjs [catalog.json] (default: the synthetic catalog, scale 0.05)
// A saved catalog has the shape fake-xtream-server serves. Nothing is printed of the rows but the first
// differing cells of at most 5 rows per table.
const { DatabaseSync } = require('node:sqlite');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-xtream-'));
const tsPath = path.join(work, 'typescript.db');
const rustPath = path.join(work, 'rust.db');
const db = new DatabaseSync(tsPath);
const adapter = {
  getFirstAsync: async (sql, ...p) => db.prepare(sql).get(...p.flat()) ?? null,
  getAllAsync: async (sql, ...p) => db.prepare(sql).all(...p.flat()),
  runAsync: async (sql, ...p) => db.prepare(sql).run(...p.flat()),
  execAsync: async sql => { db.exec(sql); },
  prepareAsync: async sql => { const stmt = db.prepare(sql); return { executeAsync: async (...p) => stmt.run(...p.flat()), finalizeAsync: async () => {} }; },
  withTransactionAsync: async fn => { db.exec('BEGIN'); try { const r = await fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  withExclusiveTransactionAsync: async fn => adapter.withTransactionAsync(() => fn(adapter)),
};

// What the server answers, by action.
const bodies = new Map();
const modules = new Map();
function load(file) {
  const filename = path.resolve(root, file);
  if (modules.has(filename)) return modules.get(filename);
  const exports = {}; modules.set(filename, exports);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, console, setTimeout, clearTimeout, setImmediate, URL, AbortSignal, TextDecoder, Response, Intl, __DEV__: false,
    require(request) {
      if (request.includes('storage/database') || (request.startsWith('.') && path.resolve(path.dirname(filename), request) === path.join(root, 'src', 'storage', 'database'))) return { getDatabase: async () => adapter, openBatchWriter: async () => ({ transaction: task => adapter.withTransactionAsync(() => task(adapter)), close: async () => {} }) };
      if (request.endsWith('/httpRequest')) return { HttpTimeoutError: class extends Error {}, withHttpResponse: async (url, consume) => consume(new Response(bodies.get(new URL(url).searchParams.get('action'))), () => {}) };
      if (request.includes('storage/catalogParental')) return { catalogParental: { allowed: () => false } };
      if (request.includes('storage/metadataAccess')) return { enrichMetadata: async () => ({ status: 'disabled' }), metadataRequestCount: () => 0 };
      if (request.includes('storage/liveCatalogPreferences')) return { liveCatalogPreferences: { read: () => ({}), revision: () => 0 } };
      if (request.includes('catalogInvalidation')) return { invalidateCatalogData() {} };
      if (request.endsWith('/i18n')) return { translate: fr => fr, getAppLanguage: () => 'fr', localeOf: () => 'fr-FR', localize: (_l, fr) => fr, pickLabel: (_l, names) => names[0] };
      if (request === 'react-native-mmkv') return { createMMKV: () => { const values = new Map(); return { getString: key => values.get(key), getBoolean: key => values.get(key), getNumber: key => values.get(key), set: (key, value) => values.set(key, value), remove: key => values.delete(key), clearAll: () => values.clear() }; } };
      if (request === 'react') return { useSyncExternalStore: () => undefined, useEffect() {}, useState: value => [value, () => {}] };
      if (!request.startsWith('.')) throw new Error(`Unmocked dependency: ${request}`);
      const base = path.resolve(path.dirname(filename), request);
      return load(path.relative(root, fs.existsSync(`${base}.ts`) ? `${base}.ts` : path.join(base, 'index.ts')));
    } }, { filename });
  return exports;
}

(async () => {
  const catalogFile = process.argv[2];
  // Served as fake-xtream-server serves a saved catalog: without the record the app kept beside each item.
  const catalog = catalogFile ? JSON.parse(fs.readFileSync(catalogFile, 'utf8'), (key, value) => (key === 'rawPayload' ? undefined : value))
    : require('./synthetic-xtream-catalog.cjs').catalog(0.05);
  const sections = [
    ['live', 'get_live_categories', catalog.liveCategories, 'get_live_streams', catalog.liveStreams],
    ['vod', 'get_vod_categories', catalog.vodCategories, 'get_vod_streams', catalog.vodStreams],
    ['series', 'get_series_categories', catalog.seriesCategories, 'get_series', catalog.series],
  ];
  const migrations = load('src/storage/migrations.ts');
  for (let v = 1; v <= migrations.DATABASE_VERSION; v++) db.exec(migrations[`migrationV${v}`]);
  db.exec('PRAGMA foreign_keys=ON');
  db.close();
  fs.copyFileSync(tsPath, rustPath);
  const reopened = new DatabaseSync(tsPath);
  Object.assign(db, { prepare: sql => reopened.prepare(sql), exec: sql => reopened.exec(sql) });

  const playlistId = 'playlist2_verify';
  // Each section's lists in files for the core, and served to TypeScript.
  const serve = (sections, step) => sections.flatMap(([section, categoryAction, categories, listAction, items]) => {
    const categoryFile = path.join(work, `${section}-categories-${step}.json`);
    const listFile = path.join(work, `${section}-list-${step}.json`);
    fs.writeFileSync(categoryFile, JSON.stringify(categories));
    fs.writeFileSync(listFile, JSON.stringify(items));
    bodies.set(categoryAction, fs.readFileSync(categoryFile));
    bodies.set(listAction, fs.readFileSync(listFile));
    return [section, categoryFile, listFile];
  });
  const files = serve(sections, 'import');

  // TypeScript, as on iOS: download, parse, then one transaction per section.
  const { fetchXtreamSection } = load('src/services/xtreamClient.ts');
  const { storeXtreamLiveSource, storeXtreamSection } = load('src/repositories/XtreamImportRepository.ts');
  let started = performance.now();
  await storeXtreamLiveSource(playlistId, 'Verify', 'https://verify.example.test', 'verify', await fetchXtreamSection('https://verify.example.test', { username: 'u', password: 'p' }, 'live'));
  for (const section of ['vod', 'series']) await storeXtreamSection(playlistId, section, await fetchXtreamSection('https://verify.example.test', { username: 'u', password: 'p' }, section));
  console.log(`TypeScript: ${Math.round(performance.now() - started)} ms`);

  // Rust: the same source row, then the sections from the same bytes.
  const rust = new DatabaseSync(rustPath);
  const source = reopened.prepare('SELECT * FROM playlists WHERE id = ?').get(playlistId);
  rust.prepare(`INSERT INTO playlists (${Object.keys(source).join(',')}) VALUES (${Object.keys(source).map(() => '?').join(',')})`).run(...Object.values(source));
  rust.close();
  const region = Intl.DateTimeFormat().resolvedOptions().locale.match(/[-_]([A-Z]{2})(?:[-_]|$)/i)?.[1]?.toUpperCase() ?? '-';
  started = performance.now();
  const core = (...args) => execFileSync('cargo', ['run', '--quiet', '--release', '--manifest-path', path.join(root, 'core/Cargo.toml'), '--example', 'xtream_import', '--', ...args], { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
  core(rustPath, playlistId, region, ...files);
  console.log(`Rust (with cargo): ${Math.round(performance.now() - started)} ms`);
  let failed = !compare('import');

  // A refresh: some entries gone, renamed or new, categories renamed, gone or new.
  const changed = (items, key, rename) => [
    ...items.filter((_, index) => index % 53 !== 7).map((item, index) => (index % 41 === 3 ? { ...item, [rename]: `${item[rename]} (2)` } : item)),
    ...items.slice(0, Math.ceil(items.length / 60)).map(item => ({ ...item, [key]: 9_000_000 + Number(item[key]) })),
  ];
  const changedCategories = categories => [...categories.slice(1).map((item, index) => (index % 9 === 0 ? { ...item, category_name: `${item.category_name} +` } : item)), { category_id: '987654', category_name: 'FR| NOUVEAU' }];
  const refreshed = [
    ['live', 'get_live_categories', changedCategories(catalog.liveCategories), 'get_live_streams', changed(catalog.liveStreams, 'stream_id', 'name')],
    ['vod', 'get_vod_categories', changedCategories(catalog.vodCategories), 'get_vod_streams', changed(catalog.vodStreams, 'stream_id', 'plot')],
    ['series', 'get_series_categories', changedCategories(catalog.seriesCategories), 'get_series', changed(catalog.series, 'series_id', 'name')],
  ];
  // Details read from movie pages since, and movies stored before `list_signature`: the same in both.
  for (const file of [tsPath, rustPath]) {
    const database = file === tsPath ? reopened : new DatabaseSync(file);
    database.exec(`UPDATE movies SET genre = 'Drame', plot = 'Lu sur la fiche' WHERE rowid % 50 = 0; UPDATE movies SET list_signature = NULL WHERE rowid % 70 = 0;
      UPDATE channels SET language = NULL WHERE rowid % 90 = 0`);
    if (database !== reopened) database.close();
  }
  const refreshFiles = serve(refreshed, 'refresh');
  const { syncXtreamCatalog } = load('src/repositories/XtreamSyncRepository.ts');
  started = performance.now();
  const lists = {};
  for (const section of ['live', 'vod', 'series']) lists[section] = await fetchXtreamSection('https://verify.example.test', { username: 'u', password: 'p' }, section);
  const report = await syncXtreamCatalog(playlistId, { liveCategories: lists.live.categories, liveStreams: lists.live.items, vodCategories: lists.vod.categories, vodStreams: lists.vod.items, seriesCategories: lists.series.categories, series: lists.series.items }, new Map());
  console.log(`TypeScript refresh: ${Math.round(performance.now() - started)} ms`);
  started = performance.now();
  const changes = JSON.parse(core('--refresh', rustPath, playlistId, region, ...refreshFiles));
  console.log(`Rust refresh (with cargo): ${Math.round(performance.now() - started)} ms`);
  for (const kind of ['categories', 'channels', 'movies', 'series']) {
    const same = JSON.stringify(report[kind]) === JSON.stringify(changes[kind]);
    console.log(`${kind} report: ${JSON.stringify(report[kind])}${same ? '' : ` ≠ ${JSON.stringify(changes[kind])} from Rust`}`);
    if (!same) failed = true;
  }
  if (!compare('refresh')) failed = true;
  reopened.close();
  fs.rmSync(work, { recursive: true, force: true });
  if (failed) { console.error('The Rust import differs from the TypeScript one.'); process.exitCode = 1; }

  function compare(step) {
  const expected = reopened;
  const actual = new DatabaseSync(rustPath, { readOnly: true });
  let same = true;
  console.log(`After the ${step}:`);
  for (const [table, order] of [['categories', 'id'], ['channels', 'id'], ['movies', 'id'], ['series', 'id'], ['aggregation_payloads', 'kind, legacy_id']]) {
    const columns = expected.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map(column => column.name);
    // quote() keeps the type: 8 and 8.0 and '8' differ.
    const sql = `SELECT ${columns.map(column => `quote("${column}") AS "${column}"`).join(', ')} FROM ${table} ORDER BY ${order}`;
    const left = expected.prepare(sql).all();
    const right = actual.prepare(sql).all();
    let differing = 0;
    for (let index = 0; index < Math.max(left.length, right.length); index++) {
      const a = left[index] ?? {}; const b = right[index] ?? {};
      const cells = columns.filter(column => a[column] !== b[column]);
      if (!cells.length) continue;
      if (++differing <= 5) console.log(`  ${table} row ${index}: ${cells.map(column => `${column}: ${String(a[column]).slice(0, 90)} ≠ ${String(b[column]).slice(0, 90)}`).join(' | ')}`);
    }
    // The insertion order: the app lists some rows in it.
    const rowids = table === 'aggregation_payloads' ? true : JSON.stringify(expected.prepare(`SELECT id FROM ${table} ORDER BY rowid`).all()) === JSON.stringify(actual.prepare(`SELECT id FROM ${table} ORDER BY rowid`).all());
    console.log(`  ${table}: ${left.length} rows, ${right.length} from Rust, ${differing} differ${rowids ? '' : ', order differs'}`);
    if (differing || left.length !== right.length || !rowids) same = false;
  }
  actual.close();
  return same;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
