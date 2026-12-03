const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { createRequire } = require('node:module');

// Resolve from the actual Router consumer, not a separately installed test copy.
const routerRequire = createRequire(require.resolve('expo-router/package.json'));
const query = routerRequire('query-string');
const decode = createRequire(routerRequire.resolve('query-string'))('decode-uri-component');
assert.equal(typeof decode, 'function', 'The CommonJS consumer must receive a callable export');
for (const value of ['Fran\u00e7ais', '\u0627\u0644\u0631\u064a\u0627\u0636\u0629', '100% + & = # /', 'movie_123', '', 'https://example.test/get.php?a=1&b=2']) {
  const encoded = query.stringify({ id: value });
  assert.equal(query.parse(encoded).id, value);
}
assert.deepEqual([...query.parse('id=one&id=two').id], ['one', 'two']);
assert.equal(query.parse('flag').flag, null);
assert.equal(query.stringify({ id: 'one', empty: undefined }, { sort: false }), 'id=one');
const started = performance.now();
for (const input of ['%FE%FF'.repeat(20000), '%'.repeat(100000), '%41'.repeat(100000)]) {
  assert.equal(typeof decode(input), 'string');
}
assert.ok(performance.now() - started < 5000, 'Malformed input must not cause runaway decoding');
console.log('Router decoder OK: actual CJS integration, Unicode, repeated keys, escaping and malformed-input stress.');
