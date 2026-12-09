#!/usr/bin/env node
/*
 * The core's search words (`core/src/search.rs`, used on Android) against TypeScript's (`searchIndex.ts`,
 * used elsewhere), on a classified database: `node scripts/verify-search-index.cjs <database>`.
 * The database is copied; TypeScript rebuilds the index of the copy, the core stages the words of every
 * identity beside it, and both are compared row by row. Only counts are printed, never a title.
 */
const { DatabaseSync } = require('node:sqlite');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const source = process.argv[2];
if (!source) { console.error('usage: node scripts/verify-search-index.cjs <classified database>'); process.exit(2); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-search-'));
const copy = path.join(work, 'catalog.db');
fs.copyFileSync(source, copy);
const db = new DatabaseSync(copy);
const adapter = {
  getFirstAsync: async (sql, ...p) => db.prepare(sql).get(...p.flat()) ?? null,
  getAllAsync: async (sql, ...p) => db.prepare(sql).all(...p.flat()),
  runAsync: async (sql, ...p) => db.prepare(sql).run(...p.flat()),
  execAsync: async sql => { db.exec(sql); },
  withTransactionAsync: async fn => { db.exec('BEGIN'); try { const r = await fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
};

function load(file) {
  const filename = path.resolve(root, file);
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, console, require(request) { throw new Error(`Unmocked dependency: ${request}`); } }, { filename });
  return exports;
}

(async () => {
  const { buildSearchIndex } = load('src/repositories/searchIndex.ts');
  db.exec('UPDATE search_index_state SET rebuild=1 WHERE id=1');
  let started = performance.now();
  const build = await buildSearchIndex(adapter, task => adapter.withTransactionAsync(() => task(adapter)), async () => {});
  console.log(`TypeScript: ${build.identities} identities in ${Math.round(performance.now() - started)} ms`);
  db.close();
  started = performance.now();
  const rust = execFileSync('cargo', ['run', '--quiet', '--release', '--manifest-path', path.join(root, 'core/Cargo.toml'), '--example', 'search_documents', '--', copy], { encoding: 'utf8' }).trim();
  console.log(`Rust: ${rust}`);
  const result = new DatabaseSync(copy, { readOnly: true });
  const rows = table => result.prepare(`SELECT canonical_id, search_key, terms FROM ${table} ORDER BY canonical_id`).all();
  const left = rows('search_documents'), right = rows('search_documents_rust');
  let differing = 0, keys = 0, terms = 0;
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const a = left[index] ?? {}, b = right[index] ?? {};
    if (a.canonical_id !== b.canonical_id || a.search_key !== b.search_key || a.terms !== b.terms) differing++;
    if (a.search_key !== b.search_key) keys++;
    if (a.terms !== b.terms) terms++;
  }
  result.close();
  fs.rmSync(work, { recursive: true, force: true });
  if (differing || left.length !== right.length) {
    console.log(`  ${left.length} identities, ${right.length} from Rust, ${differing} differ (${keys} title keys, ${terms} word lists)`);
    process.exit(1);
  }
  console.log(`  same words for all ${left.length} identities`);
})().catch(error => { console.error(error); process.exit(1); });
