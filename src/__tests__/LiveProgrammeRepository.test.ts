import { LiveProgrammeRepository } from '../repositories/LiveProgrammeRepository';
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
