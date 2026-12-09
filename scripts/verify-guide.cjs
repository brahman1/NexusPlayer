#!/usr/bin/env node
/*
 * The core's XMLTV reader (`core/src/guide.rs`, used on Android) against TypeScript's (`createXmltvStream`,
 * used elsewhere): `node scripts/verify-guide.cjs <guide.xml or .xml.gz>`.
 * Half the guide's channels are wanted and the window is the app's (three hours back, two days ahead), from
 * the guide's first start; both readers get the bytes in pieces of odd sizes, gzip unpacked by zlib for
 * TypeScript (pako in the app) and by the core itself. A guide of edge cases (entities, case, quotes, broken
 * dates and bytes, a programme cut short) is compared the same way. Only counts are printed, never a title.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const source = process.argv[2];
if (!source) { console.error('usage: node scripts/verify-guide.cjs <guide.xml or .xml.gz>'); process.exit(2); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-guide-'));

const modules = new Map();
function load(file) {
  const filename = path.resolve(root, file);
  if (modules.has(filename)) return modules.get(filename);
  const exports = {};
  modules.set(filename, exports);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, {
    exports, console, TextDecoder,
    require(request) {
      if (!request.startsWith('.')) throw new Error(`Unmocked dependency: ${request}`);
      return load(path.relative(root, path.resolve(path.dirname(filename), request)) + '.ts');
    },
  }, { filename });
  return exports;
}
const { createXmltvStream } = load('src/services/xmltvParser.ts');

const EDGE_GUIDE = Buffer.concat([
  Buffer.from('﻿<?xml version="1.0" encoding="UTF-8"?>\n<tv generator-info-name="edge">\n<channel id="a"><display-name>A &amp; co</display-name></channel>\n', 'utf8'),
  Buffer.from(`<programme start="20261207200000 +0100" stop="20261207210000 +0100" channel="a"><title lang="fr">Tom &amp; Jerry &lt;b&gt;HD&lt;/b&gt; &#233;t&#xE9; &#X1F; &AMP; &#99999999; &#xD800;</title><desc>  Une <i>description</i>\n sur deux lignes  </desc></programme>
<PROGRAMME START='20261207210000 +0100' STOP='20261207220000 +0100' CHANNEL='a'><TITLE>Majuscules</TITLE></PROGRAMME>
<programme channel = "b" start="20261207220000Z" stop="20261207230000Z"><title>Autre chaîne</title></programme>
<programme start="20261207220000 +0000" stop="20261207213000 +0000" channel="a"><title>Fin avant début</title></programme>
<programme start="20260230120000 +0000" stop="20260301130000 +0000" channel="a"><title>Trente février</title></programme>
<programme start="20261207240000 +0000" stop="20261208010000 +0000" channel="a"><title>Minuit</title><desc></desc></programme>
<programme start="20261207235960 +0000" stop="20261208010000 +0000" channel="a"><title>Seconde invalide</title></programme>
<programme start="202612080100 +0100" stop="2026120802000" channel=" a "><title>Sans secondes</title></programme>
<programme start="20261208030000 -1230" stop="20261208040000 +0530" channel="a&amp;b"><title>Entité de chaîne</title></programme>
<programme start="20261208050000 +0000" stop="20261208060000 +0000" channel="a"><title></title></programme>
<programme start="20261208060000 +0000" stop="20261208070000 +0000" channel="a"><title>   </title><desc>   </desc></programme>
<programme start="20261208070000 +0000" stop="20261208080000 +0000" channel="a"><sub-title>Sous-titre</sub-title><title><![CDATA[Données]]></title></programme>
<programme start="20261210070000 +0000" stop="20261210080000 +0000" channel="a"><title>Hors fenêtre</title></programme>
<programme start="20261208090000 +0000" stop="20261208100000 +0000" channel="a"><title>Octets `, 'utf8'),
  Buffer.from([0xc3, 0x28, 0xe2, 0x82, 0xff, 0x41]),
  Buffer.from(`</title></programme>
<programme start="20261208100000 +0000" stop="20261208110000 +0000" channel="a"><title>Coupé`, 'utf8'),
]);

const pieces = (bytes, size) => { const out = []; for (let at = 0; at < bytes.length; at += size) out.push(bytes.subarray(at, at + size)); return out; };

function typescriptRows(xml, channels, from, to, size) {
  const rows = [];
  const stream = createXmltvStream({ wanted: channel => channels.has(channel), window: { from, to } }, programme => {
    // As the database stores them: half a UTF-16 pair (`&#xD800;`) is written as U+FFFD, the core's text.
    rows.push(JSON.stringify([programme.channelTvgId, programme.title, programme.description, programme.startsAt, programme.endsAt].map(value => value?.toWellFormed() ?? value)));
  });
  for (const piece of pieces(xml, size)) stream.push(new Uint8Array(piece.buffer, piece.byteOffset, piece.byteLength));
  stream.end();
  return rows;
}

function rustRows(file, channels, from, to, size, label) {
  const channelsFile = path.join(work, `${label}-channels.json`), out = path.join(work, `${label}-${size}.jsonl`);
  fs.writeFileSync(channelsFile, JSON.stringify([...channels]));
  const line = execFileSync('cargo', ['run', '--quiet', '--release', '--manifest-path', path.join(root, 'core/Cargo.toml'), '--example', 'guide_programmes', '--',
    file, channelsFile, from, to, String(size), out], { encoding: 'utf8' }).trim();
  const text = fs.readFileSync(out, 'utf8');
  return { line, rows: text ? text.replace(/\n$/, '').split('\n') : [] };
}

function compare(label, file, xml, channels, from, to, sizes) {
  let failed = false;
  for (const size of sizes) {
    let started = performance.now();
    const left = typescriptRows(xml, channels, from, to, size);
    const tsMs = Math.round(performance.now() - started);
    const right = rustRows(file, channels, from, to, size, label);
    let differing = 0;
    for (let index = 0; index < Math.max(left.length, right.rows.length); index++) {
      if (left[index] === right.rows[index]) continue;
      differing++;
      // The edge cases are made up here: their rows can be shown.
      if (label === 'edge cases' && process.env.SHOW_EDGE) console.log(`    TypeScript ${left[index]}
    Rust       ${right.rows[index]}`);
    }
    console.log(`${label}, pieces of ${size} bytes: TypeScript ${left.length} programmes in ${tsMs} ms; Rust ${right.line}${differing ? `; ${differing} differ` : ''}`);
    if (differing || left.length !== right.rows.length) failed = true;
  }
  return failed;
}

try {
  const raw = fs.readFileSync(source);
  const gzip = raw[0] === 0x1f && raw[1] === 0x8b;
  const xml = gzip ? zlib.gunzipSync(raw) : raw;
  // Channels and the first start as written by the guide (ASCII markup: read as Latin-1 for speed).
  const text = xml.toString('latin1');
  const ids = [...new Set([...text.matchAll(/<programme\b[^>]*\bchannel="([^"]+)"/g)].map(match => match[1]))].sort();
  const wanted = new Set(ids.filter((_, index) => index % 2 === 0));
  const first = text.match(/<programme\b[^>]*\bstart="(\d{14} [+-]\d{4})"/);
  const { parseXmltvDate } = load('src/services/xmltvParser.ts');
  const origin = Date.parse(parseXmltvDate(first[1]));
  const from = new Date(origin - 3 * 3600_000 + 30 * 60_000).toISOString(), to = new Date(origin + 48 * 3600_000).toISOString();
  console.log(`${ids.length} channels in the guide, ${wanted.size} wanted, ${Math.round(raw.length / 1e6)} MB${gzip ? ' gzip' : ''}`);
  let failed = compare('guide', source, xml, wanted, from, to, [65536, 8191]);
  if (!gzip) {
    const packed = path.join(work, 'guide.xml.gz');
    fs.writeFileSync(packed, Buffer.concat([zlib.gzipSync(xml.subarray(0, xml.length >> 1)), zlib.gzipSync(xml.subarray(xml.length >> 1))]));
    failed = compare('guide in two gzip members', packed, xml, wanted, from, to, [65536]) || failed;
  }
  const edge = path.join(work, 'edge.xml');
  fs.writeFileSync(edge, EDGE_GUIDE);
  failed = compare('edge cases', edge, EDGE_GUIDE, new Set(['a', 'a&b']), '2026-12-07T00:00:00.000Z', '2026-12-09T00:00:00.000Z', [1, 3, 64, 100000]) || failed;
  if (failed) process.exit(1);
  console.log('  same programmes');
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
