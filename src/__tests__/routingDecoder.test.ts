// Deliberately exercise Router's actual CommonJS dependency without mocking it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const query = require('query-string') as { parse: (text: string) => Record<string, unknown>; stringify: (value: Record<string, unknown>) => string };

it('preserves Unicode, literal plus signs and nested URLs with the patched decoder', () => {
  for (const value of ['Français', 'رياضة', '100% + & # =', 'https://example.test/path?one=1&two=2']) {
    expect(query.parse(query.stringify({ value })).value).toBe(value);
  }
  expect(query.parse('id=one&id=two').id).toEqual(['one', 'two']);
});

it('handles long invalid percent-encoded input through the real dependency', () => {
  expect(typeof query.parse(`q=${'%FE%FF'.repeat(10000)}`).q).toBe('string');
});
