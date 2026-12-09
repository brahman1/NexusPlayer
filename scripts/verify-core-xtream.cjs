// Differential check of the Rust Xtream import (Android) against the TypeScript one (iOS, web, tests):
// the same lists, as a server sends them, go through `fetchXtreamSection` + `XtreamImportRepository` in
// one database and through the core's `XtreamSectionReader` + `store_xtream_section` in another; every
// row written must be the same, cell for cell and type for type. Then a refresh with lists changed
// (entries gone, renamed, added; categories renamed; details read since) goes through
// `syncXtreamCatalog` and the core's `refresh_xtream_catalog`: same rows again, and the same report.
// Last, an M3U playlist made from the Live list, with the oddities providers write (quotes, commas in
// titles, repeated and invalid addresses, lines without #EXTINF), goes through `parseM3uBytes` +
// `M3uImportRepository` and through the core's `M3uReader`: imported in UTF-8, refreshed in UTF-16 with
// favorites to keep, and a small one in Windows-1252.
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
  // Each batch the classification normalizes is kept, with what the TypeScript worker gave, for the core.
  const batchesInFile = path.join(work, 'batches.jsonl'), batchesOutFile = path.join(work, 'normalized-typescript.jsonl');
  const batchesIn = fs.openSync(batchesInFile, 'w'), batchesOut = fs.openSync(batchesOutFile, 'w');
  const worker = load('src/aggregation/worker.ts');
  const normalizeInTypeScript = worker.normalizeOffThread;
  let rulesWritten = false;
  worker.normalizeOffThread = async (records, config) => {
    const result = await normalizeInTypeScript(records, config);
    if (!rulesWritten) { fs.writeSync(batchesIn, `${JSON.stringify(config)}\n`); rulesWritten = true; }
    fs.writeSync(batchesIn, `${JSON.stringify(records)}\n`);
    fs.writeSync(batchesOut, `${JSON.stringify(result.contents)}\n`);
    return result;
  };
  const migrations = load('src/storage/migrations.ts');
  for (let v = 1; v <= migrations.DATABASE_VERSION; v++) db.exec(migrations[`migrationV${v}`]);
  db.exec('PRAGMA foreign_keys=ON');
  db.close();
  fs.copyFileSync(tsPath, rustPath);
  const reopened = new DatabaseSync(tsPath);
  Object.assign(db, { prepare: sql => reopened.prepare(sql), exec: sql => reopened.exec(sql) });

  // Classification: before each TypeScript pass (`rebuild`, started by the imports and refreshes below), the
  // database is copied; the core's pass (`aggregate_pass`) runs on the copy, and its rows are compared.
  const aggregation = load('src/repositories/AggregationRepository.ts');
  const directory = load('src/services/channelDirectory.ts');
  const passSnapshot = path.join(work, 'aggregation.db'), passOptions = path.join(work, 'aggregation.json');
  let passes = 0, aggregationFailed = false;
  const rebuildInTypeScript = aggregation.AggregationRepository.prototype.rebuild;
  aggregation.AggregationRepository.prototype.rebuild = async function rebuildBoth() {
    reopened.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    fs.copyFileSync(tsPath, passSnapshot);
    const anyUnavailable = Boolean(reopened.prepare('SELECT 1 AS found FROM aggregation_sources INDEXED BY aggregation_by_canonical WHERE available=0 LIMIT 1').get());
    fs.writeFileSync(passOptions, JSON.stringify({ rules: load('src/aggregation/rules.ts').aggregationRules, directoryVersion: directory.CHANNEL_DIRECTORY_VERSION,
      directory: directory.channelDirectoryEntries(), corrections: {}, preferredLanguage: 'fr', anyUnavailable,
      payloadFields: load('src/aggregation/normalize.ts').NORMALIZE_PAYLOAD_FIELDS, batch: 1024, epoch: 0 }));
    // NEXUS_KEEP_PASSES=<folder> keeps each pass's database and options, to time the core alone:
    // `cargo run --release --example aggregate_pass -- <folder>/pass-1.db <folder>/pass-1.json`.
    if (process.env.NEXUS_KEEP_PASSES) {
      fs.mkdirSync(process.env.NEXUS_KEEP_PASSES, { recursive: true });
      fs.copyFileSync(passSnapshot, path.join(process.env.NEXUS_KEEP_PASSES, `pass-${passes + 1}.db`));
      fs.copyFileSync(passOptions, path.join(process.env.NEXUS_KEEP_PASSES, `pass-${passes + 1}.json`));
    }
    const startedAt = Date.now();
    const metrics = await rebuildInTypeScript.call(this);
    const typescriptMs = Date.now() - startedAt;
    // Three pages a transaction, as the app groups them (`AGGREGATION_TRANSACTION_MS`), while the TypeScript
    // pass writes one: the rows must be the same.
    const rust = execFileSync('cargo', ['run', '--quiet', '--release', '--manifest-path', path.join(root, 'core/Cargo.toml'), '--example', 'aggregate_pass', '--', passSnapshot, passOptions],
      { encoding: 'utf8', env: { ...process.env, NEXUS_GROUP: process.env.NEXUS_GROUP ?? '3' } }).trim();
    console.log(`Classification pass ${++passes}: TypeScript ${metrics.processed} processed in ${typescriptMs} ms; Rust ${rust}`);
    if (!compareAggregation(passSnapshot)) aggregationFailed = true;
    return metrics;
  };
  // Rows of the TypeScript pass and of the core's, table by table. Only table, column and JSON key names are
  // printed, never a title.
  function compareAggregation(snapshotPath) {
    const actual = new DatabaseSync(snapshotPath, { readOnly: true });
    let same = true;
    const tables = [['canonical_contents', 'id', ['created_at', 'updated_at']], ['aggregation_sources', 'id', []], ['canonical_assignments', 'canonical_id, category_id', []],
      ['canonical_user_state', 'canonical_id', []], ['aggregation_materialized', 'kind, legacy_id', []], ['canonical_categories', 'id', []],
      ['movies', 'id', []], ['series', 'id', []], ['episodes', 'id', []], ['watch_progress', 'media_kind, media_id', []]];
    const keysDiffering = (a, b) => {
      try {
        const left = JSON.parse(a.slice(1, -1).replaceAll("''", "'")), right = JSON.parse(b.slice(1, -1).replaceAll("''", "'"));
        const keys = [...new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})])];
        return keys.filter(key => JSON.stringify(left?.[key]) !== JSON.stringify(right?.[key])).map(key => key === 'metadata'
          ? `metadata.{${[...new Set([...Object.keys(left?.metadata ?? {}), ...Object.keys(right?.metadata ?? {})])].filter(field => JSON.stringify(left?.metadata?.[field]) !== JSON.stringify(right?.metadata?.[field])).join(',')}}` : key)
          .concat(JSON.stringify(Object.keys(left ?? {})) !== JSON.stringify(Object.keys(right ?? {})) ? ['(key order)'] : []).join(',');
      } catch { return ''; }
    };
    for (const [table, order, skipped] of tables) {
      const columns = reopened.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map(column => column.name).filter(column => !skipped.includes(column));
      const sql = `SELECT ${columns.map(column => `quote("${column}") AS "${column}"`).join(', ')} FROM ${table} ORDER BY ${order}`;
      const left = reopened.prepare(sql).all(), right = actual.prepare(sql).all();
      let differing = 0;
      const names = new Map();
      for (let index = 0; index < Math.max(left.length, right.length); index++) {
        const a = left[index] ?? {}, b = right[index] ?? {};
        const cells = columns.filter(column => a[column] !== b[column]);
        if (!cells.length) continue;
        differing++;
        for (const column of cells) if (!names.has(column)) names.set(column, column.endsWith('_json') && a[column] && b[column] ? keysDiffering(a[column], b[column]) : '');
      }
      let sameOrder = true;
      try { sameOrder = JSON.stringify(reopened.prepare(`SELECT ${order} FROM ${table} ORDER BY rowid`).all()) === JSON.stringify(actual.prepare(`SELECT ${order} FROM ${table} ORDER BY rowid`).all()); } catch { /* WITHOUT ROWID */ }
      if (differing || left.length !== right.length || !sameOrder) {
        same = false;
        console.log(`  ${table}: ${left.length} rows, ${right.length} from Rust, ${differing} differ${names.size ? ` (${[...names].map(([column, keys]) => keys ? `${column}: ${keys}` : column).join('; ')})` : ''}${sameOrder ? '' : ', order differs'}`);
      }
    }
    // Indexes the first pass builds at its end (`PRESENTATION_INDEXES`) must be there on both sides.
    const indexes = database => JSON.stringify(database.prepare(`SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name IN(${tables.map(([table]) => `'${table}'`).join(',')}) ORDER BY name`).all());
    if (indexes(reopened) !== indexes(actual)) {
      same = false;
      console.log('  indexes differ');
    }
    actual.close();
    if (same) console.log('  same rows in every table');
    return same;
  }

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

  // M3U playlists.
  const { parseM3uBytes } = load('src/aggregation/parse.ts');
  const m3uRepository = load('src/repositories/M3uImportRepository.ts');
  const m3uLines = (streams, categories, step) => {
    const groups = new Map(categories.map(item => [String(item.category_id), item.category_name]));
    const lines = ['\uFEFF#EXTM3U x-tvg-url="http://epg.verify.test/guide.xml,http://epg.verify.test/guide.xml, nope" url-tvg="http://other.verify.test/x.xml"'];
    streams.forEach((item, index) => {
      const url = `http://srv.verify.test:8080/live/u/p/${item.stream_id}.ts`;
      const group = groups.get(String(item.category_id)) ?? '';
      const name = step === 'refresh' && index % 29 === 3 ? `${item.name} (2)` : item.name;
      const end = index % 7 === 0 ? '\r' : '';
      switch (index % 11) {
        case 0: lines.push(url); break;
        case 1: lines.push(`#EXTINF:-1 tvg-id='${item.epg_channel_id ?? ''}' tvg-name=${String(name).split(' ')[0]} group-title="${group}",${name}${end}`, url); break;
        case 2: lines.push(`#EXTINF:-1 tvg-language="French" tvg-country="fr" 1="un" original="o" TVG-LOGO="${item.stream_icon ?? ''}" group-title="${group}","${name}, live" HD${end}`, url); break;
        case 3: lines.push(`#EXTINF:-1 language="Arabic" country="Deutschland" group-title="${group}",${name}`, `${url}?token=${index}#x`); break;
        case 4: lines.push(`#EXTINF:-1 group-title="${group}",${name}`, url, `#EXTINF:-1 group-title="${group}",${name}`, url); break;
        case 5: lines.push(`#EXTINF:-1 tvg-name="${name}" group-title="${group}",`, url, `#EXTINF:-1 group-title="Autre",${name} bis`, url); break;
        case 6: lines.push('#EXTINF:-1,Sans adresse', '#EXTVLCOPT:http-user-agent=x', `#EXTINF:-1 tvg-id="${item.epg_channel_id ?? ''}",${name}`, ''); lines.push(url); break;
        case 7: lines.push(`http://srv.verify.test/caf%C3%A9%20${index}.ts`, `http://srv.verify.test/bad%E0%A4%A${index}.ts`); break;
        case 8: lines.push(`#EXTINF:-1 group-title="${group}",${name}`, 'ftp://srv.verify.test/x.ts', `http://srv.verify.test:99999/${index}`, 'http://srv.verify.test/a b'); break;
        case 9: if (step === 'refresh' && index % 3 === 0) break; lines.push(`  #EXTINF:-1 tvg-logo="${item.stream_icon ?? ''}" group-title="${group} ",  ${name}  `, `  ${url}  `); break;
        default: lines.push(`#EXTINF:-1 tvg-id="${item.epg_channel_id ?? ''}" tvg-logo="${item.stream_icon ?? ''}" group-title="${group}",${name}${end}`, url);
      }
    });
    if (step === 'refresh') lines.push('#EXTINF:-1 group-title="FR| NOUVEAU",Nouvelle chaîne', 'http://srv.verify.test/new.ts');
    lines.push('#EXTINF:-1,Orpheline');
    return lines.join('\n');
  };
  const utf16 = text => { const bytes = Buffer.alloc(2 + text.length * 2); bytes[0] = 0xff; bytes[1] = 0xfe; for (let i = 0; i < text.length; i++) bytes.writeUInt16LE(text.charCodeAt(i), 2 + i * 2); return bytes; };
  const windows1252 = text => Buffer.from([...text].map(c => (c === '€' ? 0x80 : c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 0x3f)));
  const m3uSteps = [
    ['playlist_m3u_verify', 'import', Buffer.from(m3uLines(catalog.liveStreams, catalog.liveCategories, 'import'), 'utf8'), null],
    ['playlist_m3u_verify', 'refresh', utf16(m3uLines(catalog.liveStreams.filter((_, index) => index % 53 !== 7), catalog.liveCategories, 'refresh')), null],
    ['playlist_m3u_1252', 'import', windows1252('#EXTM3U\n#EXTINF:-1 group-title="Fran\u00e7ais",Caf\u00e9 \u20ac TV\nhttp://srv.verify.test/1252.ts\n'), 'Windows-1252'],
  ];
  for (const [id, step, bytes, charset] of m3uSteps) {
    const file = path.join(work, `${id}-${step}.m3u`);
    fs.writeFileSync(file, bytes);
    if (step === 'refresh') {
      // Favorites and last viewings the refresh must keep, the same in both databases.
      for (const target of [reopened, new DatabaseSync(rustPath)]) {
        target.exec(`UPDATE channels SET is_favorite = 1, last_watched_at = '2026-12-01T10:00:00.000Z' WHERE playlist_id = '${id}' AND rowid % 37 = 0`);
        if (target !== reopened) target.close();
      }
    }
    const parsed = parseM3uBytes(new Uint8Array(bytes), charset);
    let expectedChanges;
    if (step === 'import') {
      await m3uRepository.storeM3uImport({ playlistId: id, name: id, sourceKind: 'm3u-url', endpoint: `https://verify.example.test/${id}.m3u`, sourceFingerprint: id, channels: parsed.channels });
      const row = reopened.prepare('SELECT * FROM playlists WHERE id = ?').get(id);
      const target = new DatabaseSync(rustPath);
      target.prepare(`INSERT INTO playlists (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
      target.close();
    } else {
      expectedChanges = await m3uRepository.replaceM3uContent(id, parsed.channels);
    }
    const output = JSON.parse(execFileSync('cargo', ['run', '--quiet', '--release', '--manifest-path', path.join(root, 'core/Cargo.toml'), '--example', 'm3u_import', '--', rustPath, id, region, file, charset ?? '-', ...(step === 'refresh' ? ['--refresh'] : [])], { stdio: ['ignore', 'pipe', 'inherit'] }).toString());
    const expected = { channels: parsed.channels.length, duplicates: parsed.duplicateCount, ignored: parsed.ignoredCount, epgUrls: parsed.epgUrls, fingerprint: parsed.fingerprint, ...(expectedChanges ? { changes: expectedChanges } : {}) };
    const same = JSON.stringify(expected) === JSON.stringify(output);
    console.log(`M3U ${id} ${step}: ${JSON.stringify(expected)}${same ? '' : ` ≠ ${JSON.stringify(output)} from Rust`}`);
    if (!same) failed = true;
    if (step === 'refresh') console.log(`  favorites kept: ${reopened.prepare('SELECT COUNT(*) AS n FROM channels WHERE playlist_id = ? AND is_favorite = 1').get(id).n}`);
    if (!compare(`M3U ${id} ${step}`)) failed = true;
  }

  // Classification: every batch the TypeScript pass normalized (`normalizeOffThread`), through the core.
  await load('src/repositories/AggregationRepository.ts').aggregationRepository.ensure();
  fs.closeSync(batchesIn); fs.closeSync(batchesOut);
  // NEXUS_KEEP_BATCHES=<file>: the batches kept for a profile of the core (`normalize_batches`).
  if (process.env.NEXUS_KEEP_BATCHES) fs.copyFileSync(batchesInFile, process.env.NEXUS_KEEP_BATCHES);
  const normalizedFile = path.join(work, 'normalized-rust.jsonl');
  execFileSync('cargo', ['run', '--quiet', '--release', '--manifest-path', path.join(root, 'core/Cargo.toml'), '--example', 'normalize_batches', '--', batchesInFile, normalizedFile], { stdio: ['ignore', 'inherit', 'inherit'] });
  const expectedBatches = fs.readFileSync(batchesOutFile, 'utf8').split('\n').filter(Boolean);
  const actualBatches = fs.readFileSync(normalizedFile, 'utf8').split('\n').filter(Boolean);
  let contents = 0, differing = 0;
  expectedBatches.forEach((line, batch) => {
    const expected = JSON.parse(line), actual = actualBatches[batch]?.startsWith('[') ? JSON.parse(actualBatches[batch]) : [];
    if (!actualBatches[batch]?.startsWith('[')) console.log(`  batch ${batch}: ${actualBatches[batch] ?? 'missing'}`);
    expected.forEach((content, index) => {
      contents++;
      if (JSON.stringify(content) === JSON.stringify(actual[index])) return;
      // Only the names of the differing fields and the rules applied: no title is printed.
      if (++differing <= 10) console.log(`  batch ${batch} content ${index}: ${Object.keys(content).filter(key => JSON.stringify(content[key]) !== JSON.stringify(actual[index]?.[key])).join(', ')}; rules ${content.trace.map(step => step.rule).join(' ')}`);
    });
  });
  console.log(`Classification: ${contents} contents in ${expectedBatches.length} batches, ${differing} differ from Rust`);
  if (differing || actualBatches.length !== expectedBatches.length) failed = true;
  if (aggregationFailed) failed = true;
  console.log(`Classification passes: ${passes}, ${aggregationFailed ? 'the core differs' : 'same rows as the core'}`);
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
    // Rows `m3u-movie:` and `m3u-series:` come from the classification `replaceM3uContent` starts first
    // (`aggregationRepository.ensure()`), which runs after either path in the app and not on the Rust side here.
    const where = table === 'movies' || table === 'series' ? ` WHERE id NOT LIKE 'm3u-%'` : '';
    const sql = `SELECT ${columns.map(column => `quote("${column}") AS "${column}"`).join(', ')} FROM ${table}${where} ORDER BY ${order}`;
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
    const rowids = table === 'aggregation_payloads' ? true : JSON.stringify(expected.prepare(`SELECT id FROM ${table}${where} ORDER BY rowid`).all()) === JSON.stringify(actual.prepare(`SELECT id FROM ${table}${where} ORDER BY rowid`).all());
    console.log(`  ${table}: ${left.length} rows, ${right.length} from Rust, ${differing} differ${rowids ? '' : ', order differs'}`);
    if (differing || left.length !== right.length || !rowids) same = false;
  }
  actual.close();
  return same;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
