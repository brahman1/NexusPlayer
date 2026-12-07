import { buildLiveCatalog, bestLiveVariant, filterLiveCatalog, type LiveRecord } from '../services/liveCatalog';
import { daysAtThisHour, localGreeting, rankLiveStations, recordViewing, recommendationLabel, routineStations, type ViewingHistory, type ViewingPreferences } from '../services/personalization';

const row = (id: string, name: string, categoryName: string): LiveRecord => ({ id, name, categoryName, playlistId: 's', sourceName: '', tvgId: null, tvgName: null, country: null, language: null, logoUrl: null, isFavorite: false, lastWatchedAt: null });
const choices: ViewingPreferences = { liveLanguages: ['ar'], audioLanguages: ['en'], subtitleLanguage: 'fr', countries: ['FR'], themes: ['sports'], dataMode: 'auto', guideOnMobileData: false, learnFromHistory: true, completed: true };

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
it('puts the national channels of a chosen country before pay-per-view slots and the rest of the alphabet', () => {
  const french: ViewingPreferences = { ...choices, liveLanguages: ['fr'], countries: ['FR'], themes: ['sports', 'cinema'] };
  const fr = (id: string, name: string, categoryName: string, extra: Partial<LiveRecord> = {}): LiveRecord => ({ ...row(id, name, categoryName), country: 'FR', language: 'fr', ...extra });
  const stations = buildLiveCatalog([
    fr('ppv', 'SOCCER PPV 110', 'FR| SPORT PPV'), fr('carte', 'A La Carte 1', 'FR| CINÉMA HD 4K'), fr('event', 'FR: EVENT 3', 'FR| SPORT EVENTS'),
    fr('cine', 'Ciné+ Frisson', 'FR| CINÉMA HD 4K', { tvgId: 'cineplusfrisson.fr' }), fr('club', 'Ciné+ Club', 'FR| CINÉMA HD 4K'), fr('sport', 'Automoto La Chaine', 'FR| SPORT'),
    fr('f2', 'France 2', 'FR| GÉNÉRAL HD/4K', { tvgId: 'france2.fr' }), fr('tf1', 'TF1', 'FR| GÉNÉRAL HD/4K', { tvgId: 'tf1.fr' }),
    fr('tsf', 'TF1 Series Films', 'FR| FILMS', { tvgId: 'tf1seriesfilms.fr' }), fr('equipe', "L'Equipe 21", 'FR| SPORT', { tvgId: 'lequipe.fr' }), fr('gen', 'AB Moteur', 'FR| GÉNÉRAL HD/4K'),
    fr('live', 'Live | PSG vs. OM | Ligue 1 | 2026-12-06 | 20:45 (GMT) | 8K EXCLUSIVE | FR: SOCCER PPV 22', 'FR| SPORT PPV'),
  ]);
  const order = rankLiveStations(stations, french, {}, [], Date.UTC(2026, 11, 6, 21)).map((item) => item.station.variants[0]!.id);
  // The TNT in its order, a cinema or sport TNT channel included; then a match on now stays with sport; idle slots go after the channels of their theme.
  expect(order.slice(0, 4)).toEqual(['tf1', 'f2', 'tsf', 'equipe']);
  expect(order.indexOf('live')).toBeLessThan(order.indexOf('gen'));
  // Of two alike channels, the one with a guide first, whatever the alphabet says.
  expect(order.indexOf('cine')).toBeLessThan(order.indexOf('club'));
  expect(order.slice(-3).sort()).toEqual(['carte', 'event', 'ppv']);
});
it('gives the national bonus only to the countries chosen', () => {
  const stations = buildLiveCatalog([{ ...row('tf1', 'TF1', 'FR| GÉNÉRAL'), country: 'FR' }]);
  const score = (countries: string[]) => rankLiveStations(stations, { ...choices, liveLanguages: [], themes: [], countries })[0]!.score;
  expect(score(['FR']) - score(['DE'])).toBeGreaterThanOrEqual(30);
});

describe('preferred countries', () => {
  const ids = (ranked: ReturnType<typeof rankLiveStations>) => ranked.map((item) => item.station.variants[0]!.id);
  it('put a French-speaking Belgian viewer\'s channels before French ones, national channels first', () => {
    const stations = buildLiveCatalog([row('tf1', 'TF1 HD', 'FR | GENERAL'), row('m6', 'M6', 'FR | GENERAL'), row('club', 'BE: CLUB RTL', 'BELGIQUE'), row('rtl', 'BE| RTL TVI HD', 'BELGIQUE'), row('une', 'BE| LA UNE', 'BE | RTBF')]);
    const ranked = rankLiveStations(stations, { ...choices, liveLanguages: ['fr'], countries: ['BE'], themes: [] });
    expect(ids(ranked).slice(0, 3)).toEqual(['une', 'rtl', 'club']);
    expect(ranked[0]?.reason).toBe('country');
  });
  it('put Algerian channels first for an Arabic-speaking viewer who chose Algeria', () => {
    const stations = buildLiveCatalog([row('mbc', 'MBC 1 AR', 'AR | GENERAL'), row('nahar', 'DZ: ENNAHAR TV', 'DZ'), row('entv', 'DZ: ENTV', 'DZ')]);
    const ranked = rankLiveStations(stations, { ...choices, liveLanguages: ['ar'], countries: ['DZ'], themes: [] });
    expect(ids(ranked)).toEqual(['entv', 'nahar', 'mbc']);
  });
  it('do not put the channels of a suggested country before those of the chosen language', () => {
    const stations = buildLiveCatalog([row('tf1', 'TF1', 'FR | GENERAL'), row('mbc', 'MBC 1 AR', 'AR | GENERAL')]);
    const ranked = rankLiveStations(stations, { ...choices, liveLanguages: ['ar'], countries: ['FR'], themes: [] });
    expect(ids(ranked)).toEqual(['mbc', 'tf1']);
  });
  it('are read from folder names the provider writes in full', () => {
    const stations = buildLiveCatalog([row('be', 'RTL TVI', 'BELGIQUE'), row('ma', '2M', 'MOROCCO'), row('lb', 'LBC', 'LIBAN')]);
    expect(Object.fromEntries(stations.map((station) => [station.variants[0]!.id, station.country]))).toEqual({ be: 'BE', ma: 'MA', lb: 'LB' });
  });
});

it('keeps only the viewer\'s countries on request', async () => {
  const stations = buildLiveCatalog([row('be', 'BE| RTL TVI', 'BELGIQUE'), row('fr', 'FR| TF1', 'FRANCE'), row('dz', 'DZ: ENTV', 'DZ'), row('x', 'Some channel', 'MISC')]);
  expect(filterLiveCatalog(stations, { countries: ['BE', 'DZ'] }).map((station) => station.variants[0]!.id).sort()).toEqual(['be', 'dz']);
  expect(filterLiveCatalog(stations, { countries: [] })).toHaveLength(4);
});
