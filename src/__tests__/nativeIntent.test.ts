import { redirectSystemPath } from '../app/+native-intent';

it.each([true, false])('rejects malformed/oversized native links before parsing (initial=%s)', (initial) => {
  for (const path of ['nexusplayer://search?q=%ED%A0%80', '/search?q=%', '/search?q=%FE%FF'.repeat(1000), '/search?q=' + 'a'.repeat(4096), '/search?x=\u0000']) {
    expect(redirectSystemPath({ path, initial })).toBe('/');
  }
});

it.each(['/watch/movie/movie_1', 'nexusplayer://search?q=%D8%B1%D9%8A%D8%A7%D8%B6%D8%A9', '/search?q=Fran%C3%A7ais', '/search?q=100%25', '/search?q=%2525'])('preserves valid native links without double decoding: %s', (path) => {
  expect(redirectSystemPath({ path, initial: false })).toBe(path);
});
