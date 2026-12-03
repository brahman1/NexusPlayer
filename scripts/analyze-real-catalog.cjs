// Classification quality report on a real Xtream catalog, run by its owner.
//
// 1. Download (owner only, credentials from the environment, never written anywhere):
//      NEXUS_TEST_SERVER=… NEXUS_TEST_USER=… NEXUS_TEST_PASSWORD=… node scripts/analyze-real-catalog.cjs --download
//    The catalog is cached in .tmp-tests/real-catalog.json (git-ignored) with the server,
//    username and password replaced, so later runs need no credentials.
// 2. Analyse (no network): node scripts/analyze-real-catalog.cjs
//    Writes .tmp-tests/real-catalog-report.json: categories, genres, unclassified items,
//    duplicates and which provider fields are filled. No stream URL or credential.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-tests');
const cacheFile = path.join(outDir, 'real-catalog.json');
const reportFile = path.join(outDir, 'real-catalog-report.json');
const db = new DatabaseSync(':memory:');
const adapter = {
  getFirstAsync: async (sql, ...p) => db.prepare(sql).get(...p) ?? null,
  getAllAsync: async (sql, ...p) => db.prepare(sql).all(...p),
  runAsync: async (sql, ...p) => db.prepare(sql).run(...p),
  execAsync: async sql => { db.exec(sql); },
  prepareAsync: async sql => { const stmt = db.prepare(sql); return { executeAsync: async (...p) => stmt.run(...p), finalizeAsync: async () => {} }; },
  withTransactionAsync: async fn => { db.exec('BEGIN'); try { const r = await fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
};
adapter.withExclusiveTransactionAsync = fn => adapter.withTransactionAsync(() => fn(adapter));

const modules = new Map();
function load(file) {
  const filename = path.resolve(root, file);
  if (modules.has(filename)) return modules.get(filename);
  const exports = {}; modules.set(filename, exports);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, console: { ...console, info() {} }, fetch, URL, Response, Headers, TextDecoder, AbortController, AbortSignal, setTimeout, clearTimeout, setImmediate, __DEV__: false,
    require(request) {
      if (request.includes('storage/database')) return { getDatabase: async () => adapter };
      if (request.includes('storage/catalogParental')) return { catalogParental: { allowed: () => true } };
      if (request.includes('storage/metadataAccess')) return { enrichMetadata: async () => ({ status: 'disabled' }), metadataRequestCount: () => 0 };
      if (request.includes('storage/liveCatalogPreferences')) return { liveCatalogPreferences: { read: () => ({}), revision: () => 0 } };
      if (request.includes('catalogInvalidation')) return { invalidateCatalogData() {} };
      if (request.endsWith('/i18n')) return { translate: fr => fr, getAppLanguage: () => 'fr' };
      if (request === 'react-native') return { Platform: { OS: 'android' } };
      if (!request.startsWith('.')) throw new Error(`Unmocked dependency: ${request}`);
      return load(path.relative(root, path.resolve(path.dirname(filename), `${request}.ts`)));
    } }, { filename });
  return exports;
}

async function download() {
  const { NEXUS_TEST_SERVER: server, NEXUS_TEST_USER: username, NEXUS_TEST_PASSWORD: password } = process.env;
  if (!server || !username || !password) throw new Error('NEXUS_TEST_SERVER, NEXUS_TEST_USER and NEXUS_TEST_PASSWORD are required for --download');
  const catalog = await load('src/services/xtreamClient.ts').fetchXtreamCatalog(server, { username, password });
  let text = JSON.stringify(catalog);
  // Some panels echo account URLs in payloads (direct_source…): scrub every secret before caching.
  for (const secret of [password, username, new URL(load('src/services/xtreamClient.ts').normalizeXtreamServer(server)).host])
    text = text.split(secret).join('redacted');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(cacheFile, text);
  console.log(`Catalog cached (${(text.length / 1048576).toFixed(1)} MB, credentials removed): ${path.relative(root, cacheFile)}`);
}

const share = (part, total) => total ? Math.round(1000 * part / total) / 10 : 0;
const filled = value => value !== null && value !== undefined && String(value).trim() !== '' && String(value) !== '0' && String(value) !== '[]';

async function analyse() {
  if (!fs.existsSync(cacheFile)) throw new Error('No cached catalog: run with --download first');
  const catalog = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  const migrations = load('src/storage/migrations.ts');
  for (let v = 1; v <= migrations.DATABASE_VERSION; v++) db.exec(migrations[`migrationV${v}`]);
  db.exec('PRAGMA foreign_keys=ON');
  const started = Date.now();
  await load('src/repositories/XtreamImportRepository.ts').storeXtreamCatalog('real', 'Real source', 'https://provider.invalid', 'real', catalog);
  const imported = Date.now();
  const metrics = await new (load('src/repositories/AggregationRepository.ts').AggregationRepository)().ensure();
  const all = sql => db.prepare(sql).all();

  // Unclassified: no genre or theme (platform collections and hidden system categories do not count).
  const kinds = all(`SELECT kind, COUNT(*) n, SUM(CASE WHEN NOT EXISTS(SELECT 1 FROM canonical_assignments a JOIN canonical_categories k ON k.id=a.category_id WHERE a.canonical_id=c.id AND a.category_id<>'other' AND k.axis IN('theme','genre','custom')) THEN 1 ELSE 0 END) unclassified,
    SUM(CASE WHEN EXISTS(SELECT 1 FROM canonical_assignments a JOIN canonical_categories k ON k.id=a.category_id WHERE a.canonical_id=c.id AND k.axis='system') THEN 1 ELSE 0 END) hidden
    FROM canonical_contents c GROUP BY kind`).map(r => ({ ...r, unclassifiedPct: share(r.unclassified, r.n) }));
  const genres = all(`SELECT c.kind, a.category_id genre, COUNT(DISTINCT c.id) n FROM canonical_contents c JOIN canonical_assignments a ON a.canonical_id=c.id GROUP BY c.kind, a.category_id ORDER BY c.kind, n DESC`);
  // Provider folders with what aggregation made of them: the main input to improve rules.
  const folders = all(`SELECT s.legacy_kind kind, COALESCE(cat.name,'') folder, COUNT(*) items,
      SUM(CASE WHEN json_extract(s.normalized_json,'$.genres')='["other"]' THEN 1 ELSE 0 END) other
    FROM aggregation_sources s
    LEFT JOIN channels ch ON s.legacy_kind='channel' AND ch.id=s.legacy_id
    LEFT JOIN movies mv ON s.legacy_kind='movie' AND mv.id=s.legacy_id
    LEFT JOIN series se ON s.legacy_kind='series' AND se.id=s.legacy_id
    LEFT JOIN categories cat ON cat.id=COALESCE(ch.category_id, mv.category_id, se.category_id)
    GROUP BY s.legacy_kind, folder ORDER BY items DESC`);
  const folderGenres = all(`SELECT s.legacy_kind kind, COALESCE(cat.name,'') folder, j.value genre, COUNT(*) n FROM aggregation_sources s
    LEFT JOIN channels ch ON s.legacy_kind='channel' AND ch.id=s.legacy_id
    LEFT JOIN movies mv ON s.legacy_kind='movie' AND mv.id=s.legacy_id
    LEFT JOIN series se ON s.legacy_kind='series' AND se.id=s.legacy_id
    LEFT JOIN categories cat ON cat.id=COALESCE(ch.category_id, mv.category_id, se.category_id), json_each(s.normalized_json,'$.genres') j
    GROUP BY 1,2,3`);
  const genresByFolder = new Map();
  for (const row of folderGenres) {
    const key = `${row.kind}\0${row.folder}`;
    genresByFolder.set(key, [...genresByFolder.get(key) ?? [], `${row.genre}:${row.n}`]);
  }
  for (const folder of folders) folder.genres = genresByFolder.get(`${folder.kind}\0${folder.folder}`) ?? [];

  // Which provider fields exist, per kind: tells what local-only classification can rely on.
  const fields = {};
  for (const { kind, payload } of all('SELECT kind, payload FROM aggregation_payloads')) {
    const value = JSON.parse(payload), stats = fields[kind] ??= { items: 0, filled: {} };
    stats.items++;
    for (const [key, field] of Object.entries(value)) if (filled(field)) stats.filled[key] = (stats.filled[key] ?? 0) + 1;
  }
  for (const stats of Object.values(fields)) stats.filled = Object.fromEntries(Object.entries(stats.filled).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, `${share(n, stats.items)}%`]));

  const locale = all(`SELECT legacy_kind kind, json_extract(normalized_json,'$.language') language, json_extract(normalized_json,'$.country') country, COUNT(*) n
    FROM aggregation_sources GROUP BY 1,2,3 ORDER BY n DESC LIMIT 60`);
  const duplicates = all(`SELECT c.kind, COUNT(*) identities, SUM(n) sources FROM (SELECT canonical_id, COUNT(*) n FROM aggregation_sources GROUP BY canonical_id HAVING n>1) d JOIN canonical_contents c ON c.id=d.canonical_id GROUP BY c.kind`);
  const samples = kind => ({
    unclassified: all(`SELECT json_extract(s.raw_json,'$.name') name, json_extract(s.raw_json,'$.category') folder, json_extract(s.raw_json,'$.genre') genre FROM aggregation_sources s
      WHERE s.legacy_kind='${kind}' AND json_extract(s.normalized_json,'$.genres')='["other"]' ORDER BY random() LIMIT 40`),
    titles: all(`SELECT json_extract(s.raw_json,'$.name') raw, c.title, c.release_year year, json_extract(s.normalized_json,'$.language') language, json_extract(s.normalized_json,'$.quality') quality, json_extract(s.normalized_json,'$.genres') genres
      FROM aggregation_sources s JOIN canonical_contents c ON c.id=s.canonical_id WHERE s.legacy_kind='${kind}' ORDER BY random() LIMIT 40`),
    merged: all(`SELECT c.title, json_group_array(json_extract(s.raw_json,'$.name')) names FROM aggregation_sources s JOIN canonical_contents c ON c.id=s.canonical_id
      WHERE s.legacy_kind='${kind}' GROUP BY c.id HAVING COUNT(*)>1 ORDER BY random() LIMIT 20`),
  });
  const report = {
    date: new Date().toISOString(), importMs: imported - started, aggregationMs: Date.now() - imported,
    rows: { channels: catalog.liveStreams.length, movies: catalog.vodStreams.length, series: catalog.series.length },
    aggregation: { processed: metrics.processed, merged: metrics.merged, proposed: metrics.proposed },
    kinds, genres, duplicates, fields, locale, folders,
    samples: { channel: samples('channel'), movie: samples('movie'), series: samples('series') },
  };
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 1));
  console.log(JSON.stringify({ kinds, duplicates, folders: folders.length, report: path.relative(root, reportFile) }, null, 1));
}

(process.argv.includes('--download') ? download() : analyse()).catch(error => {
  // Never print raw errors: they may contain request URLs with credentials.
  const known = String(error?.message ?? '').match(/required for --download|No cached catalog|Unmocked dependency: [\w@/.-]+|HTTP \d{3}|timeout|ENOTFOUND|ECONNREFUSED|ECONNRESET/i);
  console.error(JSON.stringify({ errorClass: error?.name, reason: known?.[0] ?? 'Failed; private error details suppressed' }));
  process.exitCode = 1;
});
