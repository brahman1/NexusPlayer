import { stableId, xtreamId } from '../utils/ids';

it('preserves installed source and episode identities', () => {
  for (const [kind,value] of [['movie','playlist_old:123'],['channel','playlist_old:live:123'],['series','playlist_old:456'],['episode','series_old:789']]) {
    expect(xtreamId(kind!,value!)).toBe(stableId(kind!,value!));
  }
});

it('keeps every provider and source identity distinct without a short hash', () => {
  const ids = new Set<string>();
  for (const source of ['playlist2_test_a','playlist2_test_b']) {
    for (let provider=1;provider<=150_000;provider++) ids.add(xtreamId('movie',`${source}:${provider}`));
  }
  expect(ids.size).toBe(300_000);
  expect(xtreamId('movie','playlist2_test_a:123')).not.toBe(xtreamId('series','playlist2_test_a:123'));
  const seriesA=xtreamId('series','playlist2_test_a:1'),seriesB=xtreamId('series','playlist2_test_b:1');
  expect(xtreamId('episode',`${seriesA}:9`)).not.toBe(xtreamId('episode',`${seriesB}:9`));
  expect(xtreamId('episode',`${seriesA}:9`)).toContain(seriesA);
});
