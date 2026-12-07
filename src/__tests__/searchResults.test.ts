import { withArtwork, type SearchResult } from '../repositories/DiscoveryRepository';
import { groupSearchResults } from '../services/searchRanking';

const result = (kind: SearchResult['kind'], id: string, subtitle: string | null = null): SearchResult => ({ id, kind, title: id, subtitle });

it('groups results by kind, the group of the most relevant result first', () => {
  const groups = groupSearchResults([result('movie', 'm1'), result('channel', 'c1'), result('series', 's1'), result('programme', 'p1'), result('movie', 'm2')]);
  expect(groups.map((group) => [group.kind, group.items.length])).toEqual([['movie', 2], ['channel', 1], ['series', 1], ['programme', 1]]);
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

it('says what a channel airs now, and shows a programme once when two guides of its channel carry it', async () => {
  const db = {
    getAllAsync: jest.fn(async (sql: string) => {
      if (sql.includes('tvg_id IN')) return [{ tvgId: 'tf1.fr', id: 'c9', name: 'TF1', logo: 'tf1.png' }, { tvgId: 'TF1.fr', id: 'c9', name: 'TF1', logo: 'tf1.png' }];
      if (sql.includes('FROM channels')) return [{ id: 'c1', image: 'logo.png', onAir: 'Live: Journal de 20h' }, { id: 'c2', image: null, onAir: null }];
      return [];
    }),
  };
  const at = (title: string, guide: string): SearchResult => ({ id: title, kind: 'programme', title, subtitle: guide, startsAt: '2026-12-07T18:45:00Z', endsAt: '2026-12-07T19:00:00Z' });
  const decorated = await withArtwork(db as unknown as Parameters<typeof withArtwork>[0], [
    result('channel', 'c1'), { ...result('channel', 'c2'), subtitle: 'Belgique' }, result('channel', 'c3'),
    at('Live: TF1 Rendez-vous Sport', 'TF1.fr'), at('TF1, rendez-vous sport', 'tf1.fr'),
  ], '2026-12-07T18:50:00Z');
  expect(decorated.map((item) => [item.title, item.subtitle])).toEqual([
    ['c1', 'Journal de 20h'], ['c2', 'Belgique'], ['c3', null], ['TF1, rendez-vous sport', 'TF1'],
  ]);
});
