import { render } from '@testing-library/react-native';

import { HomeHero, type HomeFeature } from '../components/HomeHero';
import { LiveNowCard } from '../components/LiveNowCard';
import { guideNowNext, guideOnAir, type StationGuide } from '../repositories/LiveProgrammeRepository';
import { airedShare, featuredLiveTile, placeholderPlot, guideByStream, homeLiveRows, homeRowsShown, liveTileNamed, plausibleYear } from '../services/homeFeed';
import type { LiveStation } from '../services/liveCatalog';
import { getDatabase } from '../storage/database';

jest.mock('../storage/database', () => ({ getDatabase: jest.fn() }));
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));

const station = (id: string, extra: Partial<LiveStation> = {}): LiveStation => ({
  id, name: id.toUpperCase(), network: null, theme: 'general', country: null, logoUrl: null, searchText: id, sortKey: id,
  isFavorite: false, lastWatchedAt: null,
  variants: [{ id: `${id}-hd`, playlistId: 's', sourceName: '', categoryName: '', name: id, tvgId: null, tvgName: null, logoUrl: null, country: null, language: null, isFavorite: false, lastWatchedAt: null, quality: 'hd', displayName: id, searchText: id }],
  ...extra,
});
const slot = (title: string, startsAt = '2026-12-04T20:00:00.000Z', endsAt = '2026-12-04T21:00:00.000Z') => ({ title, description: null, startsAt, endsAt });
const onAir = (title: string): StationGuide => ({ now: slot(title), next: null });

describe('home live rows', () => {
  const ranked = [
    station('tf1', { country: 'FR' }),
    station('bein', { theme: 'sports', country: 'QA' }),
    station('echourouk', { country: 'DZ', lastWatchedAt: '2026-12-01T20:00:00Z' }),
    station('canal-algerie', { country: 'DZ', isFavorite: true }),
    station('rmc', { theme: 'sports', country: 'FR', lastWatchedAt: '2026-12-03T20:00:00Z' }),
  ];
  const guide = new Map([['bein', onAir('Ligue 1')], ['echourouk', onAir('Journal')]]);
  const rows = homeLiveRows(ranked, guide, ['DZ']);
  const ids = (items: { station: LiveStation }[]) => items.map((item) => item.station.id);

  it('puts favorites first, then what is on air, keeping the ranking, without blank channels', () => {
    expect(ids(rows.onNow)).toEqual(['canal-algerie', 'bein', 'echourouk']);
    expect(rows.onNow[1]?.now?.title).toBe('Ligue 1');
    expect(rows.onNow[0]?.now).toBeNull();
    // The same channel filed in several folders: one card, the best ranked copy's.
    const twice = homeLiveRows([...ranked, station('bein2', { name: 'BEIN', theme: 'sports' })], new Map([...guide, ['bein2', onAir('Ligue 1')]]), []);
    expect(ids(twice.onNow)).toEqual(['canal-algerie', 'bein', 'echourouk']);
    expect(ids(twice.sport)).toEqual(['bein', 'rmc']);
    // A source without any guide: the channels in their ranking, rather than an empty row.
    expect(ids(homeLiveRows(ranked, new Map(), []).onNow)).toEqual(['canal-algerie', 'tf1', 'bein', 'echourouk', 'rmc']);
  });

  it('builds the sport, my channels and home country rows', () => {
    expect(ids(rows.sport)).toEqual(['bein', 'rmc']);
    expect(ids(rows.mine)).toEqual(['canal-algerie', 'rmc', 'echourouk']);
    expect(ids(rows.fromHome)).toEqual(['echourouk', 'canal-algerie']);
    expect(homeLiveRows(ranked, guide, []).fromHome).toEqual([]);
  });

  it('leaves out the stations it is told to hide (event channels with nothing on)', () => {
    const hidden = homeLiveRows(ranked, guide, ['DZ'], new Set(['bein', 'echourouk']));
    expect(ids(hidden.sport)).toEqual(['rmc']);
    expect(ids(hidden.onNow)).not.toContain('echourouk');
  });

  it('opens the first row with the channels usually watched at this hour, and features them first', () => {
    const usual = homeLiveRows(ranked, guide, ['DZ'], undefined, new Set(['echourouk']));
    expect(ids(usual.onNow)).toEqual(['echourouk', 'canal-algerie', 'bein']);
    expect(usual.onNow[0]?.routine).toBe(true);
    expect(featuredLiveTile(usual)?.station.id).toBe('echourouk');
    // Without a programme on air, the featured tile looks further.
    expect(featuredLiveTile(homeLiveRows(ranked, guide, [], undefined, new Set(['tf1'])))?.station.id).toBe('bein');
  });

  it('keeps the guide of a channel whose identifier changed when the catalog was read again', () => {
    const byStream = guideByStream(guide, ranked);
    expect(byStream.get('bein-hd')?.now?.title).toBe('Ligue 1');
    // The same streams under a new station identifier.
    const reread = ranked.map((item) => ({ ...item, id: `${item.id}-v2` }));
    const rows = homeLiveRows(reread, byStream, []);
    expect(ids(rows.onNow)).toEqual(['canal-algerie-v2', 'bein-v2', 'echourouk-v2']);
    expect(rows.onNow[1]?.now?.title).toBe('Ligue 1');
    expect(liveTileNamed(rows, 'BEIN')?.station.id).toBe('bein-v2');
  });

  it('features the same channel before and after the guide is read', () => {
    const before = homeLiveRows(ranked, new Map(), []);
    const after = homeLiveRows(ranked, guide, []);
    expect(featuredLiveTile(before, false)?.station.id).toBe('canal-algerie');
    expect(featuredLiveTile(before)).toBeNull();
    // A favorite on air stays featured once the guide says what it shows.
    const favoriteOnAir = new Map([...guide, ['canal-algerie', onAir('Match')]]);
    expect(featuredLiveTile(homeLiveRows(ranked, favoriteOnAir, []))?.station.id).toBe('canal-algerie');
    expect(featuredLiveTile(after)?.station.id).toBe('bein');
  });

  it('features a programme on air, on a favorite before sport', () => {
    expect(featuredLiveTile(rows)?.station.id).toBe('bein');
    const favoriteOnAir = homeLiveRows(ranked, new Map([...guide, ['canal-algerie', onAir('Match')]]), []);
    expect(featuredLiveTile(favoriteOnAir)?.now?.title).toBe('Match');
    expect(featuredLiveTile(homeLiveRows(ranked, new Map(), []))).toBeNull();
  });

  it('measures the aired share and drops release years still to come', () => {
    expect(airedShare(slot('x'), Date.parse('2026-12-04T20:15:00Z'))).toBeCloseTo(0.25);
    expect(airedShare(slot('x'), Date.parse('2026-12-04T22:00:00Z'))).toBe(1);
    expect(plausibleYear(2050, new Date('2026-12-04'))).toBeNull();
    // Next year is an announcement (`Avatar 5` · 2027), not a release.
    expect(plausibleYear(2027, new Date('2026-12-04'))).toBeNull();
    expect(plausibleYear(2026, new Date('2026-12-04'))).toBe(2026);
    expect(['TBA', ' tba. ', 'À venir', 'Coming soon', null, ''].map(placeholderPlot)).toEqual([true, true, true, true, false, false]);
    expect(placeholderPlot('TBA: the story of a team')).toBe(false);
    expect(plausibleYear(1994)).toBe(1994);
  });
});

describe('guide now and next', () => {
  it('reads both in one query and pairs them by station', async () => {
    const getAllAsync = jest.fn().mockResolvedValue([
      { channelId: 'tf1-hd', ...slot('Journal', '2026-12-04T19:30:00.000Z', '2026-12-04T20:10:00.000Z') },
      { channelId: 'tf1-hd', ...slot('Film', '2026-12-04T20:10:00.000Z', '2026-12-04T22:00:00.000Z') },
      { channelId: 'tf1-hd', ...slot('Magazine', '2026-12-04T22:00:00.000Z', '2026-12-04T23:00:00.000Z') },
      { channelId: 'bein-hd', ...slot('Avant-match', '2026-12-04T20:30:00.000Z', '2026-12-04T20:45:00.000Z') },
    ]);
    jest.mocked(getDatabase).mockResolvedValue({ getAllAsync } as never);
    const guide = await guideNowNext([station('tf1'), station('bein')], new Date('2026-12-04T20:00:00.000Z'));
    expect(getAllAsync).toHaveBeenCalledTimes(1);
    expect(guide.get('tf1')?.now?.title).toBe('Journal');
    expect(guide.get('tf1')?.next?.title).toBe('Film');
    expect(guide.get('bein')).toEqual({ now: null, next: expect.objectContaining({ title: 'Avant-match' }) });
    expect(await guideNowNext([])).toEqual(new Map());
  });

  it('reads now and next of the channels on air, however far down the ranking', async () => {
    const blanks = Array.from({ length: 300 }, (_, index) => station(`blank${index}`));
    const getAllAsync = jest.fn()
      .mockResolvedValueOnce([{ playlistId: 's', key: 'tf1' }])
      .mockResolvedValueOnce([{ channelId: 'tf1-hd', ...slot('Journal', '2026-12-04T19:30:00.000Z', '2026-12-04T20:10:00.000Z') }]);
    jest.mocked(getDatabase).mockResolvedValue({ getAllAsync } as never);
    const guide = await guideOnAir([...blanks, station('tf1')], new Date('2026-12-04T20:00:00.000Z'));
    expect([...guide.keys()]).toEqual(['tf1']);
    expect(getAllAsync.mock.calls[1]![0]).toContain('IN (?)');
  });
});

describe('home cards', () => {
  it('names the channel and says when the guide has nothing', async () => {
    const view = await render(<LiveNowCard now={Date.parse('2026-12-04T20:30:00Z')} onPress={jest.fn()} tile={{ station: station('tf1'), now: null, next: null }} width={220} />);
    expect(view.getByText('Programme non communiqué')).toBeTruthy();
    expect(view.getAllByText('TF1').length).toBeGreaterThan(0);
    await view.unmount();
  });

  it('shows the live badge, the programme and what follows', async () => {
    const feature: HomeFeature = { key: 'live:bein', live: true, eyebrow: 'BEIN · Sport', title: 'Ligue 1', meta: ['20:45 – 22:45', 'Reste 52 min'], progress: 0.5,
      note: 'À suivre : Débrief à 22:45', primary: { label: 'Regarder en direct', icon: 'play', onPress: jest.fn() } };
    const view = await render(<HomeHero feature={feature} />);
    expect(view.getByText('● EN DIRECT')).toBeTruthy();
    expect(view.getByText('Ligue 1')).toBeTruthy();
    expect(view.getByText('À suivre : Débrief à 22:45')).toBeTruthy();
    expect(view.getByLabelText('Regarder en direct')).toBeTruthy();
    await view.unmount();
  });
});

it('shows eight home rows at most, a movie row and a series row among them', () => {
  const priority = ['live', 'resume', 'matches', 'mine', ['moviesForYou', 'movies'], 'sport', ['seriesForYou', 'series'], 'because', 'country', 'movies', 'series'] as const;
  type Row = 'live' | 'resume' | 'matches' | 'mine' | 'moviesForYou' | 'movies' | 'sport' | 'seriesForYou' | 'series' | 'because' | 'country';
  const all: Row[] = ['live', 'resume', 'matches', 'mine', 'moviesForYou', 'movies', 'sport', 'seriesForYou', 'series', 'because', 'country'];
  const full = homeRowsShown(all, priority);
  expect(full.size).toBe(8);
  expect([...full]).toEqual(['live', 'resume', 'matches', 'mine', 'moviesForYou', 'sport', 'seriesForYou', 'because']);
  // Without suggestions, the featured rows take their place; empty rows leave room to the next ones.
  expect([...homeRowsShown<Row>(['live', 'movies', 'series', 'sport', 'country'], priority)]).toEqual(['live', 'movies', 'sport', 'series', 'country']);
  expect(homeRowsShown<Row>([], priority).size).toBe(0);
});
