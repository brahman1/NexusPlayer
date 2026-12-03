// Import benchmark on a deterministic synthetic Xtream catalog (no network, in-memory DB).
// Usage: node scripts/bench-import.cjs [scale=1] [--json out.json] [--max-ms N] [--max-calls N]
// --max-calls is the CI gate: SQLite call counts are deterministic, wall time is not.
// scale=1 reproduces the reference volume: 44,167 live / 131,030 movies / 28,335 series.
// The native cost on devices is dominated by JS<->SQLite calls, so they are counted per stage.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const args = process.argv.slice(2);
const option = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null;
const optionValues = new Set(['--json', '--max-ms', '--max-calls'].map(option).filter(Boolean));
const scale = Number(args.find(a => /^[\d.]+$/.test(a) && !optionValues.has(a)) ?? 1);
const jsonOut = option('--json');
const maxMs = option('--max-ms') ? Number(option('--max-ms')) : null;
const maxCalls = option('--max-calls') ? Number(option('--max-calls')) : null;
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
      if (request.includes('storage/database')) return { getDatabase: async () => adapter };
      if (request.includes('storage/catalogParental')) return { catalogParental: { allowed: () => false } };
      if (request.includes('storage/metadataAccess')) return { enrichMetadata: async () => ({ status: 'disabled' }), metadataRequestCount: () => 0 };
      if (request.includes('storage/liveCatalogPreferences')) return { liveCatalogPreferences: { read: () => ({}), revision: () => 0 } };
      if (request.includes('catalogInvalidation')) return { invalidateCatalogData() {} };
      if (request.endsWith('/i18n')) return { translate: fr => fr, getAppLanguage: () => 'fr' };
      if (!request.startsWith('.')) throw new Error(`Unmocked dependency: ${request}`);
      return load(path.relative(root, path.resolve(path.dirname(filename), `${request}.ts`)));
    } }, { filename });
  return exports;
}

// Deterministic generator (mulberry32) with realistic provider-style names.
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rand = rng(20261203);
const pick = list => list[Math.floor(rand() * list.length)];
const countries = ['FR', 'UK', 'US', 'DE', 'ES', 'IT', 'AR', 'TR', 'PT', 'NL', 'BE', 'MA'];
const genres = ['SPORT', 'NEWS', 'KIDS', 'MOVIES', 'MUSIC', 'DOCS', 'ENTERTAINMENT', 'CINEMA'];
// ~60 words, 3 per title: mostly unique titles with a realistic share of duplicates/remakes.
const words = ['Night', 'Star', 'River', 'Shadow', 'Ocean', 'Empire', 'Code', 'Storm', 'Dream', 'Legacy', 'Fire', 'City', 'Secret', 'Last', 'Golden', 'Silent', 'Broken', 'Wild', 'Iron', 'Crystal', 'Hidden', 'Lost', 'Dark', 'Bright', 'Frozen', 'Royal', 'Desert', 'Winter', 'Summer', 'Echo', 'Blade', 'Ghost', 'Heart', 'Kingdom', 'Island', 'Road', 'Moon', 'Sun', 'Wolf', 'Eagle', 'Tiger', 'Garden', 'Mirror', 'Signal', 'Harbor', 'Valley', 'Thunder', 'Velvet', 'Atlas', 'Orbit', 'Paper', 'Stone', 'Glass', 'Crown', 'Dragon', 'Phoenix', 'Raven', 'Saint', 'Hunter', 'Angel'];
const qualities = ['HD', 'FHD', '4K', 'SD', ''];
function categories(n, prefix) { return Array.from({ length: n }, (_, i) => ({ category_id: String(i + 1), category_name: `${pick(countries)} | ${prefix} ${pick(genres)} ${i + 1}`, parent_id: 0 })); }
function catalog(s) {
  const live = Math.round(44167 * s), movies = Math.round(131030 * s), series = Math.round(28335 * s);
  const liveCategories = categories(Math.max(1, Math.round(900 * s)), 'TV');
  const vodCategories = categories(Math.max(1, Math.round(600 * s)), 'VOD');
  const seriesCategories = categories(Math.max(1, Math.round(300 * s)), 'SERIES');
  const title = () => `${pick(words)} ${pick(words)} ${pick(words)}`;
  return {
    liveCategories, vodCategories, seriesCategories,
    liveStreams: Array.from({ length: live }, (_, i) => ({ num: i + 1, stream_id: 100000 + i, name: `${pick(countries)}: ${title()} ${pick(qualities)}`.trim(), stream_type: 'live', stream_icon: `https://logo.example.test/${i}.png`, epg_channel_id: `ch${i}.example`, category_id: pick(liveCategories).category_id, tv_archive: rand() < 0.1 ? 1 : 0, tv_archive_duration: 7 })),
    vodStreams: Array.from({ length: movies }, (_, i) => ({ num: i + 1, stream_id: 500000 + i, name: `${title()} (${1970 + Math.floor(rand() * 56)})`, stream_type: 'movie', stream_icon: `https://img.example.test/m${i}.jpg`, rating: (rand() * 10).toFixed(1), category_id: pick(vodCategories).category_id, container_extension: pick(['mp4', 'mkv']), added: String(1700000000 + i) })),
    series: Array.from({ length: series }, (_, i) => ({ num: i + 1, series_id: 900000 + i, name: `${title()} ${rand() < 0.3 ? `S${1 + Math.floor(rand() * 5)}` : ''}`.trim(), cover: `https://img.example.test/s${i}.jpg`, plot: 'Synthetic plot.', genre: pick(genres), releaseDate: `${1990 + Math.floor(rand() * 36)}-01-01`, rating: (rand() * 10).toFixed(1), category_id: pick(seriesCategories).category_id })),
  };
}

(async () => {
  const migrations = load('src/storage/migrations.ts');
  for (let v = 1; v <= migrations.DATABASE_VERSION; v++) db.exec(migrations[`migrationV${v}`]);
  db.exec('PRAGMA foreign_keys=ON');
  const t0 = performance.now();
  const data = catalog(scale);
  const stages = { generateMs: Math.round(performance.now() - t0) };
  const snapshot = () => ({ ...calls });
  const diff = (a, b) => ({ prepared: b.prepared - a.prepared, run: b.run - a.run, read: b.read - a.read });

  // Same staged writes as the app: Live commits first, then movies, then series.
  const { storeXtreamLiveSource, storeXtreamSection, finishXtreamStagedImport } = load('src/repositories/XtreamImportRepository.ts');
  let before = snapshot(); let t = performance.now();
  const result = { channels: await storeXtreamLiveSource('bench', 'Bench source', 'https://bench.example.test', 'bench-fingerprint', { categories: data.liveCategories, items: data.liveStreams }) };
  stages.liveReadyMs = Math.round(performance.now() - t);
  result.movies = await storeXtreamSection('bench', 'vod', { categories: data.vodCategories, items: data.vodStreams });
  result.series = await storeXtreamSection('bench', 'series', { categories: data.seriesCategories, items: data.series });
  await finishXtreamStagedImport('bench', null);
  stages.importMs = Math.round(performance.now() - t); stages.importCalls = diff(before, snapshot());

  let aggregation = null;
  try {
    const { AggregationRepository } = load('src/repositories/AggregationRepository.ts');
    before = snapshot(); t = performance.now();
    aggregation = await new AggregationRepository().ensure();
    stages.aggregationMs = Math.round(performance.now() - t); stages.aggregationCalls = diff(before, snapshot());
  } catch (error) { stages.aggregationSkipped = String(error?.message ?? error).slice(0, 160); }

  const count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  const report = {
    scale, node: process.version, date: new Date().toISOString(),
    rows: { channels: count('channels'), movies: count('movies'), series: count('series'), categories: count('categories') },
    stages, totalMs: (stages.importMs ?? 0) + (stages.aggregationMs ?? 0), totalCalls: calls.prepared + calls.run + calls.read,
    importResult: result, aggregation, heapMb: Math.round(process.memoryUsage().heapUsed / 1048576),
    foreignKeyErrors: db.prepare('PRAGMA foreign_key_check').all().length,
  };
  console.log(JSON.stringify(report, null, 2));
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2));
  if (report.foreignKeyErrors) process.exitCode = 1;
  if (maxMs && report.totalMs > maxMs) { console.error(`Regression: ${report.totalMs} ms > ${maxMs} ms`); process.exitCode = 1; }
  if (maxCalls && report.totalCalls > maxCalls) { console.error(`Regression: ${report.totalCalls} SQLite calls > ${maxCalls}`); process.exitCode = 1; }
  db.close();
})().catch(error => { console.error(error); process.exitCode = 1; });
