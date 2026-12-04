import { guideBetween, LiveProgrammeRepository, stationsWithGuide } from '../repositories/LiveProgrammeRepository';
import { buildLiveCatalog, type LiveRecord } from '../services/liveCatalog';
import { getDatabase } from '../storage/database';
jest.mock('../storage/database', () => ({ getDatabase: jest.fn() }));

it('loads only real on-air EPG records in one query, deduplicates variants and respects ranking', async () => {
  const row = (id: string, name: string): LiveRecord => ({ id, name, playlistId: 's', sourceName: '', categoryName: 'FR', tvgId: null, tvgName: null, logoUrl: null, language: null, country: null, isFavorite: false, lastWatchedAt: null });
  const stations = buildLiveCatalog([row('one-hd', 'TF1 HD'), row('one-fhd', 'TF1 FHD'), row('two', 'France 2 HD')]).reverse();
  const getAllAsync = jest.fn().mockResolvedValue([
    { id: 'ep1', channelId: 'one-hd', title: 'Real programme' }, { id: 'ep1', channelId: 'one-fhd', title: 'Real programme' }, { id: 'ep2', channelId: 'two', title: 'Another real programme' },
  ]);
  jest.mocked(getDatabase).mockResolvedValue({ getAllAsync } as never);
  const cards = await new LiveProgrammeRepository().now(stations, new Date('2026-10-16T12:00:00Z'));
  expect(getAllAsync).toHaveBeenCalledTimes(1); expect(cards).toHaveLength(2);
  expect(cards[0]?.stationId).toBe(stations[0]?.id);
  expect(getAllAsync.mock.calls[0]?.[0]).toContain('ep.starts_at <= ? AND ep.ends_at > ?');
  expect(cards.map((card) => card.title)).toEqual(['Real programme', 'Another real programme']);
});
it('does not query or invent programmes without channels', async () => {
  expect(await new LiveProgrammeRepository().now([])).toEqual([]);
});

describe('guide windows', () => {
  const row = (id: string, name: string, tvgId: string | null = null): LiveRecord => ({ id, name, playlistId: 's', sourceName: '', categoryName: 'FR', tvgId, tvgName: null, logoUrl: null, language: null, country: null, isFavorite: false, lastWatchedAt: null });
  const from = new Date('2026-10-16T18:00:00Z');
  const to = new Date('2026-10-16T21:00:00Z');

  it('reads each station once, keeps the first variant guide and gives stations without data an empty day', async () => {
    const stations = buildLiveCatalog([row('a-hd', 'TF1 HD'), row('a-fhd', 'TF1 FHD'), row('b', 'France 2 HD')]);
    const tf1 = stations.find((station) => station.name.startsWith('TF1'))!;
    const [first, second] = tf1.variants;
    const getAllAsync = jest.fn().mockResolvedValue([
      { channelId: first!.id, title: 'Journal', description: null, startsAt: '2026-10-16T18:00:00Z', endsAt: '2026-10-16T18:40:00Z' },
      { channelId: second!.id, title: 'Journal (copie)', description: null, startsAt: '2026-10-16T18:00:00Z', endsAt: '2026-10-16T18:40:00Z' },
      { channelId: first!.id, title: 'Film', description: 'Un film', startsAt: '2026-10-16T19:00:00Z', endsAt: '2026-10-16T21:00:00Z' },
    ]);
    jest.mocked(getDatabase).mockResolvedValue({ getAllAsync } as never);
    const schedule = await guideBetween(stations, from, to);
    expect(getAllAsync).toHaveBeenCalledTimes(1);
    expect(schedule.get(tf1.id)?.map((slot) => slot.title)).toEqual(['Journal', 'Film']);
    const other = stations.find((station) => station.id !== tf1.id)!;
    expect(schedule.get(other.id)).toEqual([]);
  });

  it('keeps only stations whose source has programmes in the window, in the given order', async () => {
    const stations = buildLiveCatalog([row('a', 'Alpha', 'alpha.fr'), row('b', 'Beta'), row('c', 'Gamma', 'gamma.fr')]);
    const getAllAsync = jest.fn().mockResolvedValue([{ playlistId: 's', key: 'gamma.fr' }, { playlistId: 's', key: 'Beta' }, { playlistId: 'other', key: 'alpha.fr' }]);
    jest.mocked(getDatabase).mockResolvedValue({ getAllAsync } as never);
    const found = await stationsWithGuide(stations, from, to);
    expect(found.map((station) => station.name).sort()).toEqual(['Beta', 'Gamma']);
    expect(found.map((station) => station.id)).toEqual(stations.filter((station) => station.name !== 'Alpha').map((station) => station.id));
  });

  it('does not query without stations', async () => {
    jest.mocked(getDatabase).mockClear();
    expect((await guideBetween([], from, to)).size).toBe(0);
    expect(getDatabase).not.toHaveBeenCalled();
  });
});
