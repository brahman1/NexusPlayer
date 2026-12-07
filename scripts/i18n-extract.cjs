#!/usr/bin/env node
/**
 * Lists the texts of the app (`tx(fr, en)` and `translate(fr, en)`), keyed by their English version:
 * a text built with values (`Saving ${count} channels…`) becomes a template (`Saving {0} channels…`).
 * `node scripts/i18n-extract.cjs` prints the keys missing from each language catalog (src/i18n/*.ts);
 * `--json` prints every key with its French version, to translate.
 */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..', 'src');
const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!['__tests__', 'testSupport', 'i18n'].includes(entry.name)) walk(full); }
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) files.push(full);
  }
})(root);

/** The text of a literal, `{0}`, `{1}`… in place of the values of a template; null for anything else. */
function textOf(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;
    node.templateSpans.forEach((span, index) => { text += `{${index}}${span.literal.text}`; });
    return text;
  }
  return null;
}

// The French and English arguments of each call that translates.
const CALLS = { tx: [0, 1], translate: [0, 1], localize: [1, 2] };
// Label tables read through `pickLabel` or `localize`: `[French, English]` pairs in these constants,
// `{ fr, en }` objects (the catalog categories), and names kept per language under the same keys.
const PAIR_TABLES = new Set(['THEME_LABELS', 'TOPIC_LABELS', 'LANGUAGE_NAMES', 'labels']);
const KEYED_TABLES = { COUNTRY_NAMES: 'COUNTRY_NAMES_EN' };
const FRENCH_TO_ENGLISH_TABLES = new Set(['CATEGORY_NAMES_EN']);

const keys = new Map();
let skipped = 0;
const objectOf = (node) => {
  const entries = new Map();
  if (node && ts.isObjectLiteralExpression(node)) for (const property of node.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const name = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) ? property.name.text : null;
    const value = textOf(property.initializer);
    if (name !== null && value !== null) entries.set(name, value);
  }
  return entries;
};
for (const file of files) {
  const relative = path.relative(root, file).split(path.sep).join('/');
  const add = (french, english) => {
    if (english === null || french === null) skipped++;
    else if (!keys.has(english)) keys.set(english, { fr: french, file: relative });
  };
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const tables = new Map();
  (function visit(node, table) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && CALLS[node.expression.text]) {
      const [french, english] = CALLS[node.expression.text];
      if (node.arguments.length === english + 1) add(textOf(node.arguments[french]), textOf(node.arguments[english]));
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      table = node.name.text;
      tables.set(table, node.initializer);
    }
    if (table && PAIR_TABLES.has(table) && ts.isArrayLiteralExpression(node) && node.elements.length === 2) {
      const [french, english] = node.elements.map(textOf);
      if (french !== null && english !== null) add(french, english);
    }
    if (ts.isObjectLiteralExpression(node)) {
      const entries = objectOf(node);
      if (entries.has('fr') && entries.has('en')) add(entries.get('fr'), entries.get('en'));
    }
    ts.forEachChild(node, (child) => visit(child, table));
  })(source, null);
  for (const [frenchTable, englishTable] of Object.entries(KEYED_TABLES)) {
    if (!tables.has(frenchTable)) continue;
    const french = objectOf(tables.get(frenchTable));
    for (const [code, english] of objectOf(tables.get(englishTable))) add(french.get(code) ?? english, english);
  }
  for (const name of FRENCH_TO_ENGLISH_TABLES) for (const [french, english] of objectOf(tables.get(name))) add(french, english);
}

if (process.argv.includes('--json')) {
  process.stdout.write(JSON.stringify([...keys].map(([en, { fr, file }]) => ({ en, fr, file })), null, 1));
} else {
  let missing = 0;
  for (const catalogFile of fs.readdirSync(path.join(root, 'i18n')).filter((name) => /^[a-z]{2}\.ts$/.test(name))) {
    const text = fs.readFileSync(path.join(root, 'i18n', catalogFile), 'utf8');
    const absent = [...keys.keys()].filter((key) => !text.includes(JSON.stringify(key)));
    missing += absent.length;
    console.log(`${catalogFile}: ${keys.size - absent.length}/${keys.size} texts${absent.length ? `, missing:\n  ${absent.slice(0, 30).join('\n  ')}` : ''}`);
  }
  console.log(`${keys.size} texts, ${skipped} calls built otherwise (left in English)`);
  process.exitCode = missing ? 1 : 0;
}
