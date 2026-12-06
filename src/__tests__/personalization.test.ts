import { buildLiveCatalog, bestLiveVariant, type LiveRecord } from '../services/liveCatalog';
import { daysAtThisHour, localGreeting, rankLiveStations, recordViewing, recommendationLabel, routineStations, type ViewingHistory, type ViewingPreferences } from '../services/personalization';

const row = (id: string, name: string, categoryName: string): LiveRecord => ({ id, name, categoryName, playlistId: 's', sourceName: '', tvgId: null, tvgName: null, country: null, language: null, logoUrl: null, isFavorite: false, lastWatchedAt: null });
const choices: ViewingPreferences = { liveLanguages: ['ar'], audioLanguages: ['en'], subtitleLanguage: 'fr', countries: ['FR'], themes: ['sports'], dataMode: 'auto', learnFromHistory: true, completed: true };

it('prioritizes Arabic sports over the connection-region style of ranking, without hiding any channel', () => {
  const stations = buildLiveCatalog([row('fr', 'TF1 HD', 'FR | GENERAL'), row('ar', 'beIN SPORTS 1 AR HD', 'AR | SPORT'), row('dz', 'ENNAHAR TV HD', 'DZ')]);
  const ranked = rankLiveStations(stations, choices);
  expect(ranked[0]?.station.variants[0]?.id).toBe('ar');
  expect(ranked).toHaveLength(stations.length);
  expect(ranked[0]?.reason).toBe('language');
});
it('ignores accidental short views, bounds history, and lets recent habits decay', () => {
  expect(recordViewing({}, 'tap', 2)).toEqual({});
  const stations = buildLiveCatalog([row('one', 'TF1', 'FR')]);
  const fresh = recordViewing({}, stations[0]!.id, 600, 1000);
  expect(rankLiveStations(stations, choices, fresh, [], 1000)[0]!.score).toBeGreaterThan(rankLiveStations(stations, choices, fresh, [], 1000 + 90 * 86_400_000)[0]!.score);
  let history = {};
  for (let i = 0; i < 400; i++) history = recordViewing(history, String(i), 30, i);
  expect(Object.keys(history)).toHaveLength(300);
});
it('supports less-often and paused learning without erasing favorites or removing content', () => {
  const stations = buildLiveCatalog([row('one', 'TF1', 'FR'), row('two', 'France 2', 'FR')]);
  const ranked = rankLiveStations(stations, choices, {}, [stations[0]!.id]);
  expect(ranked.at(-1)?.station.id).toBe(stations[0]!.id);
  const id = stations[0]!.id;
  const history = recordViewing({}, id, 600);
  expect(rankLiveStations(stations, { ...choices, learnFromHistory: false }, history).map((item) => item.score)).toEqual(rankLiveStations(stations, choices).map((item) => item.score));
});
it('selects only real variants and respects language before data-saver resolution', () => {
  const stations = buildLiveCatalog([row('sd', 'TF1 AR SD', 'FR'), row('hd', 'TF1 AR HD', 'FR'), row('fhd', 'TF1 AR FHD', 'FR'), row('4k', 'TF1 AR 4K', 'FR'), row('fr', 'TF1 FR SD', 'FR')]);
  const station = stations[0]!;
  expect(bestLiveVariant(station, ['ar'], 'saver').id).toBe('sd');
  expect(bestLiveVariant(station, ['ar'], 'auto').id).toBe('fhd');
  expect(bestLiveVariant(station, ['ar'], 'best').id).toBe('4k');
});
it('greets using local time in both app languages', () => {
  expect(localGreeting('fr', 9)).toBe('Bonjour'); expect(localGreeting('fr', 22)).toBe('Bonsoir');
  expect(localGreeting('en', 15)).toBe('Good afternoon');
});

it('puts first the channel usually watched at this time of day, before favorites', () => {
  const stations = buildLiveCatalog([row('news', 'Le 20h TV', 'FR'), row('fav', 'Canal Favori', 'FR')]).map((station) => station.variants[0]!.id === 'fav' ? { ...station, isFavorite: true } : station);
  const news = stations.find((station) => station.variants[0]!.id === 'news')!.id;
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
  // The player records every 30 s: one long evening is one day at each hour it covered.
  let history: ViewingHistory = {};
  for (let minute = 0; minute < 120; minute += 0.5) history = recordViewing(history, news, 30, at(1, 20) + minute * 60_000);
  expect(history[news]!.hours![20]).toBe(1);
  expect(history[news]!.hours![21]).toBe(1);
  expect(routineStations(history, choices, at(2, 20, 30)).size).toBe(0);
  // A second evening: a habit at 20:00, felt from 19:00 to 21:00.
  history = recordViewing(history, news, 600, at(2, 20, 15));
  expect(daysAtThisHour(history[news], at(3, 20, 30))).toBe(2.5);
  expect([...routineStations(history, choices, at(3, 20, 30))]).toEqual([news]);
  const evening = rankLiveStations(stations, choices, history, [], at(3, 20, 30));
  expect(evening.map((item) => [item.station.id, item.reason])).toEqual([[news, 'routine'], [expect.any(String), 'favorite']]);
  expect(recommendationLabel('routine', 'fr')).toBe('Souvent regardée à cette heure');
  // Not in the morning, not once the habit is three weeks old, nor with learning paused.
  expect(rankLiveStations(stations, choices, history, [], at(3, 9))[0]!.reason).toBe('favorite');
  expect(routineStations(history, choices, at(25, 20, 30)).size).toBe(0);
  expect(routineStations(history, { learnFromHistory: false }, at(3, 20, 30)).size).toBe(0);
  // Less often still wins.
  expect(rankLiveStations(stations, choices, history, [news], at(3, 20, 30)).at(-1)!.station.id).toBe(news);
});
