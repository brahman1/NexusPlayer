const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const directory = path.resolve(process.argv[2] || 'dist-release-nov01-android/_expo/static/js/android');
const file = fs.readdirSync(directory).find((name) => name.endsWith('.map'));
assert.ok(file, 'Export a production source map first');
function sources(map) { return [...(map.sources || []), ...(map.sections || []).flatMap((section) => sources(section.map))]; }
const names = sources(JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'))).map((name) => name.replace(/\\/g, '/'));
assert.ok(names.length > 1000, 'Expected a complete native bundle map');
for (const pattern of [/\/node_modules\/(?:node-forge|deepmerge|glob|minimatch)\//, /\/node_modules\/expo\/node_modules\/zod\//, /\/node_modules\/zod\/v3\//]) {
  assert.ok(!names.some((name) => pattern.test('/' + name)), `Build-only vulnerable dependency entered runtime: ${pattern}`);
}
assert.ok(names.some((name) => name.includes('upstream-uri-decoder')), 'The patched upstream decoder must be in the actual bundle');
const lock = require('../package-lock.json');
assert.equal(lock.packages['node_modules/upstream-uri-decoder'].version, '0.5.1');
assert.ok(names.some((name) => /node_modules\/zod\/v4\//.test(name)), 'Application validation must use Zod 4');
assert.ok(!names.some((name) => /\/(?:\.tmp-tests|release)\//.test(name)), 'Test and handoff copies must never enter the app');
console.log(`Runtime inventory OK: ${names.length} mapped modules, patched URI decoder, Zod 4; listed build-only advisory packages absent. Not a general security certification.`);
