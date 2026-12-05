import { withArtwork, type SearchResult } from '../repositories/DiscoveryRepository';
import { groupSearchResults } from '../screens/SearchScreen';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const result = (kind: SearchResult['kind'], id: string, subtitle: string | null = null): SearchResult => ({ id, kind, title: id, subtitle });

it('groups results with what is on air first', () => {
  const groups = groupSearchResults([result('movie', 'm1'), result('channel', 'c1'), result('series', 's1'), result('programme', 'p1'), result('movie', 'm2')]);
  expect(groups.map((group) => [group.kind, group.items.length])).toEqual([['channel', 1], ['programme', 1], ['movie', 2], ['series', 1]]);
});

it('adds posters and logos, and names the channel airing a programme', async () => {
  const db = {
    getAllAsync: jest.fn(async (sql: string) => {
      if (sql.includes('FROM movies')) return [{ id: 'm1', image: 'poster.jpg' }];
      if (sql.includes('tvg_id IN')) return [{ tvgId: 'tf1.fr', id: 'c9', name: 'TF1 HD', logo: 'tf1.png' }];
      if (sql.includes('FROM channels')) return [{ id: 'c1', image: 'logo.png' }];
      return [];
    }),
  };
  const decorated = await withArtwork(db as unknown as Parameters<typeof withArtwork>[0], [result('movie', 'm1'), result('channel', 'c1'), result('programme', 'p1', 'tf1.fr'), result('programme', 'p2', 'unknown'), result('series', 's1')]);
  expect(decorated.map((item) => item.imageUrl ?? null)).toEqual(['poster.jpg', 'logo.png', 'tf1.png', null, null]);
  expect(decorated[2]).toMatchObject({ channelId: 'c9' });
  expect(decorated[2]!.subtitle).toContain('TF1');
  expect(decorated[3]).toMatchObject({ subtitle: 'unknown' });
});
