// Import benchmark on a deterministic synthetic Xtream catalog (no network, in-memory DB).
// Usage: node scripts/bench-import.cjs [scale=1] [--json out.json] [--max-ms N] [--max-calls N] [--max-refresh-calls N] [--catalog saved-catalog.json]
// --catalog file.json replaces the synthetic catalog with a saved one (same shape as fake-xtream-server's), whole, without scale.
// --max-calls is the CI gate: SQLite call counts are deterministic, wall time is not.
// The refresh stage replays the same list the next day (a few renamed, removed and new titles):
// --max-refresh-calls gates its SQLite calls apart from the import's.
// --max-db-mb gates the size of the database once imported and classified (its pages, as on a device).
// scale=1 reproduces the reference volume: 44,167 live / 131,030 movies / 28,335 series.
// The native cost on devices is dominated by JS<->SQLite calls, so they are counted per stage.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const args = process.argv.slice(2);
const option = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null;
const optionValues = new Set(['--json', '--max-ms', '--max-calls', '--max-refresh-calls', '--max-db-mb', '--catalog'].map(option).filter(Boolean));
const scale = Number(args.find(a => /^[\d.]+$/.test(a) && !optionValues.has(a)) ?? 1);
const jsonOut = option('--json');
const maxMs = option('--max-ms') ? Number(option('--max-ms')) : null;
const maxCalls = option('--max-calls') ? Number(option('--max-calls')) : null;
const maxRefreshCalls = option('--max-refresh-calls') ? Number(option('--max-refresh-calls')) : null;
const maxDbMb = option('--max-db-mb') ? Number(option('--max-db-mb')) : null;
const root = path.resolve(__dirname, '..');

const db = new DatabaseSync(':memory:');
const calls = { prepared: 0, run: 0, read: 0 };
const adapter = {
  getFirstAsync: async (sql, ...p) => { calls.read++; return db.prepare(sql).get(...p) ?? null; },
  getAllAsync: async (sql, ...p) => { calls.read++; return db.prepare(sql).all(...p); },
  runAsync: async (sql, ...p) => { calls.run++; return db.prepare(sql).run(...p); },
  execAsync: async sql => { calls.run++; db.exec(sql); },
  prepareAsync: async sql => {
    const stmt = db.prepare(sql);
    return { executeAsync: async (...p) => { calls.prepared++; return stmt.run(...p); }, finalizeAsync: async () => {} };
  },
  withTransactionAsync: async fn => {
    db.exec('BEGIN');
    try { const r = await fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  },
  withExclusiveTransactionAsync: async fn => adapter.withTransactionAsync(() => fn(adapter)),
};

const modules = new Map();
function load(file) {
  const filename = path.resolve(root, file);
  if (modules.has(filename)) return modules.get(filename);
  const exports = {}; modules.set(filename, exports);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, console, setTimeout, clearTimeout, setImmediate, URL, AbortSignal, TextDecoder, __DEV__: false,
    require(request) {
      if (request.includes('storage/database') || (request.startsWith('.') && path.resolve(path.dirname(filename), request) === path.join(root, 'src', 'storage', 'database'))) return { getDatabase: async () => adapter, openBatchWriter: async () => ({ transaction: task => adapter.withTransactionAsync(() => task(adapter)), close: async () => {} }) };
      if (request.includes('storage/catalogParental')) return { catalogParental: { allowed: () => false } };
      if (request.includes('storage/metadataAccess')) return { enrichMetadata: async () => ({ status: 'disabled' }), metadataRequestCount: () => 0 };
      if (request.includes('storage/liveCatalogPreferences')) return { liveCatalogPreferences: { read: () => ({}), revision: () => 0 } };
      if (request.includes('catalogInvalidation')) return { invalidateCatalogData() {} };
      if (request.endsWith('/i18n')) return { translate: fr => fr, getAppLanguage: () => 'fr' };
      if (request === 'react-native-mmkv') return { createMMKV: () => { const values = new Map(); return { getString: key => values.get(key), getBoolean: key => values.get(key), getNumber: key => values.get(key), set: (key, value) => values.set(key, value), remove: key => values.delete(key), clearAll: () => values.clear() }; } };
      if (request === 'react') return { useSyncExternalStore: () => undefined, useEffect() {}, useState: value => [value, () => {}] };
      if (!request.startsWith('.')) throw new Error(`Unmocked dependency: ${request}`);
      return load(path.relative(root, path.resolve(path.dirname(filename), `${request}.ts`)));
    } }, { filename });
  return exports;
}

const { catalog } = require('./synthetic-xtream-catalog.cjs');

(async () => {
  const migrations = load('src/storage/migrations.ts');
  for (let v = 1; v <= migrations.DATABASE_VERSION; v++) db.exec(migrations[`migrationV${v}`]);
  db.exec('PRAGMA foreign_keys=ON');
  const t0 = performance.now();
  // A saved catalog is served as fake-xtream-server serves it: without the provider's original record kept beside each item.
  const data = option('--catalog') ? load('src/services/xtreamClient.ts').deduplicateXtreamCatalog(JSON.parse(fs.readFileSync(option('--catalog'), 'utf8'), (key, value) => (key === 'rawPayload' ? undefined : value))) : catalog(scale);
  // A real-sized catalog needs the lossless ids new sources get; 32-bit legacy hashes collide past ~100k titles.
  const playlistId = option('--catalog') ? 'playlist2_bench' : 'bench';
  const stages = { generateMs: Math.round(performance.now() - t0) };
  const snapshot = () => ({ ...calls });
  const diff = (a, b) => ({ prepared: b.prepared - a.prepared, run: b.run - a.run, read: b.read - a.read });

  // Same staged writes as the app: Live commits first, then movies, then series.
  const { storeXtreamLiveSource, storeXtreamSection, finishXtreamStagedImport } = load('src/repositories/XtreamImportRepository.ts');
  let before = snapshot(); let t = performance.now();
  const result = { channels: await storeXtreamLiveSource(playlistId, 'Bench source', 'https://bench.example.test', 'bench-fingerprint', { categories: data.liveCategories, items: data.liveStreams }) };
  stages.liveReadyMs = Math.round(performance.now() - t);
  result.movies = await storeXtreamSection(playlistId, 'vod', { categories: data.vodCategories, items: data.vodStreams });
  result.series = await storeXtreamSection(playlistId, 'series', { categories: data.seriesCategories, items: data.series });
  await finishXtreamStagedImport(playlistId, null);
  stages.importMs = Math.round(performance.now() - t); stages.importCalls = diff(before, snapshot());

  let aggregation = null;
  try {
    const { AggregationRepository } = load('src/repositories/AggregationRepository.ts');
    before = snapshot(); t = performance.now();
    aggregation = await new AggregationRepository().ensure();
    stages.aggregationMs = Math.round(performance.now() - t); stages.aggregationCalls = diff(before, snapshot());
  } catch (error) { stages.aggregationSkipped = String(error?.message ?? error).slice(0, 160); }

  const importCalls = calls.prepared + calls.run + calls.read;
  // The next day's list: 1% of channels renamed, one in a thousand gone, a dozen new movies.
  const next = structuredClone(data);
  next.liveStreams.forEach((item, index) => { if (index % 100 === 0) item.name += ' HD'; });
  next.liveStreams = next.liveStreams.filter((_, index) => index % 1000 !== 1);
  next.vodStreams.push(...next.vodStreams.slice(0, 12).map((item, index) => ({ ...item, stream_id: 990000 + index })));
  const { syncXtreamCatalog } = load('src/repositories/XtreamSyncRepository.ts');
  before = snapshot(); t = performance.now();
  const refresh = await syncXtreamCatalog(playlistId, next, new Map());
  stages.refreshMs = Math.round(performance.now() - t); stages.refreshCalls = diff(before, snapshot());
  const refreshCalls = stages.refreshCalls.prepared + stages.refreshCalls.run + stages.refreshCalls.read;

  const count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  const report = {
    scale, node: process.version, date: new Date().toISOString(),
    rows: { channels: count('channels'), movies: count('movies'), series: count('series'), categories: count('categories') },
    stages, totalMs: (stages.importMs ?? 0) + (stages.aggregationMs ?? 0), totalCalls: importCalls, refreshCalls, refresh,
    importResult: result, aggregation, heapMb: Math.round(process.memoryUsage().heapUsed / 1048576),
    dbMb: Math.round(db.prepare('PRAGMA page_count').get().page_count * db.prepare('PRAGMA page_size').get().page_size / 104857.6) / 10,
    foreignKeyErrors: db.prepare('PRAGMA foreign_key_check').all().length,
  };
  console.log(JSON.stringify(report, null, 2));
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2));
  if (report.foreignKeyErrors) process.exitCode = 1;
  if (maxMs && report.totalMs > maxMs) { console.error(`Regression: ${report.totalMs} ms > ${maxMs} ms`); process.exitCode = 1; }
  if (maxCalls && report.totalCalls > maxCalls) { console.error(`Regression: ${report.totalCalls} SQLite calls > ${maxCalls}`); process.exitCode = 1; }
  if (maxDbMb && report.dbMb > maxDbMb) { console.error(`Regression: database of ${report.dbMb} MB > ${maxDbMb} MB`); process.exitCode = 1; }
  if (maxRefreshCalls && report.refreshCalls > maxRefreshCalls) { console.error(`Regression: ${report.refreshCalls} refresh SQLite calls > ${maxRefreshCalls}`); process.exitCode = 1; }
  db.close();
})().catch(error => { console.error(error); process.exitCode = 1; });
