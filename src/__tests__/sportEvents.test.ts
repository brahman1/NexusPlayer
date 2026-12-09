import type { LiveStation } from '../services/liveCatalog';
import { deadEventStations, isDeadSportEvent, isMatchTitle, matchSides, readSportEvent, sportEventStations, sportEventStationsInSlices, sportTiming, tonightMatches } from '../services/sportEvents';

const now = Date.parse('2026-12-06T19:00:00Z');
const iso = (time: number) => new Date(time).toISOString();
const HOUR = 3_600_000;
const station = (id: string, name: string, extra: Partial<LiveStation> = {}): LiveStation => ({
  id, name, network: null, theme: 'sports', country: 'FR', logoUrl: null, searchText: id, sortKey: id, isFavorite: false, lastWatchedAt: null,
  variants: [{ id: `${id}-v`, playlistId: 's', sourceName: '', categoryName: '', name, tvgId: null, tvgName: null, logoUrl: null, country: 'FR', language: null, isFavorite: false, lastWatchedAt: null, quality: 'hd', displayName: name, searchText: id }],
  ...extra,
});

describe('sport event names', () => {
  it('reads a provider event channel: the match, its competition, state, time and channel', () => {
    expect(readSportEvent('Live | PSG vs. OM | Ligue 1 | 2026-12-06 | 20:45 (GMT) | 8K EXCLUSIVE | FR: SOCCER PPV 22', now))
      .toEqual({ title: 'PSG vs. OM', competition: 'Ligue 1', status: 'live', at: Date.parse('2026-12-06T20:45:00Z'), exact: true, channel: 'SOCCER PPV 22' });
    expect(readSportEvent('ENDED | DING JUNHUI - WU YIZE | Thu 03 Dec 14:00 CET (FR) | 8K EXCLUSIVE | FR: MAX PPV 1', now))
      .toMatchObject({ title: 'DING JUNHUI - WU YIZE', status: 'ended', at: Date.parse('2026-12-03T13:00:00Z'), exact: true });
    expect(readSportEvent('End | Al Hilal FC vs. Diriyah Club | all | 03-12-2026 | 00:00 (GMT) | 8K EXCLUSIVE | FR: SOCCER PPV 27', now))
      .toMatchObject({ title: 'Al Hilal FC vs. Diriyah Club', competition: null, status: 'ended' });
  });

  it('reads a time given with a country, in that country\'s time', () => {
    // Norway in winter: one hour ahead of UTC.
    expect(readSportEvent('Füchse Berlin vs PSG @ Dec 3 6:40 PM :Viaplay NO 03', now))
      .toMatchObject({ title: 'Füchse Berlin vs PSG', at: Date.parse('2026-12-03T17:40:00Z'), exact: true, channel: 'Viaplay NO 03' });
    // Without a country the time is only approximate.
    expect(readSportEvent('Real Madrid vs Barcelona @ Dec 3 9:30 PM :Ruutu  04', now)).toMatchObject({ exact: false });
  });

  it('tells an empty slot, and dates replays with or without their year', () => {
    expect(readSportEvent('NO EVENT STREAMING NOW - | 8K EXCLUSIVE | FR: DAZN PPV 48', now).status).toBe('empty');
    expect(isDeadSportEvent('NO EVENT STREAMING NOW - | 8K EXCLUSIVE | FR: DAZN PPV 48')).toBe(true);
    expect(isDeadSportEvent('TF1 HD')).toBe(false);
    expect(readSportEvent('Auxerre - PSG 06.12', now).at).toBe(Date.parse('2026-12-06T00:00:00Z'));
    expect(readSportEvent('Barcelona vs PSG 01.10.25', now).at).toBe(Date.parse('2025-10-01T00:00:00Z'));
    // A date later in the year than today is last year's.
    expect(readSportEvent('PSG - Lens 26.12', now).at).toBe(Date.parse('2025-12-26T00:00:00Z'));
  });

  it('knows a match title and its two sides', () => {
    expect(isMatchTitle('Ligue 1 : PSG - OM')).toBe(true);
    expect(isMatchTitle('Lakers vs Celtics')).toBe(true);
    expect(isMatchTitle('Le journal de 20h')).toBe(false);
    expect(matchSides('Auxerre - PSG 06.12')).toEqual(['Auxerre', 'PSG']);
    expect(matchSides('Le journal')).toEqual([]);
  });

  it("wants two sides, or an individual sport's competition, before calling a title a match", () => {
    // A programme about a competition, a numbered show: no match.
    expect(isMatchTitle('La Premier League sur Canal+')).toBe(false);
    expect(isMatchTitle('RedZone - Week 14')).toBe(false);
    expect(isMatchTitle('Ligue 1 : Journée 14')).toBe(false);
    expect(isMatchTitle('Le Grand Talk - Le meilleur de la semaine en football européen')).toBe(false);
    // Two sides, written with `/` too; a long side only with `vs`.
    expect(isMatchTitle('Ligue 1 : Lens / Monaco')).toBe(true);
    expect(isMatchTitle('Premier League : Arsenal - Chelsea')).toBe(true);
    expect(isMatchTitle('Paris Saint-Germain vs Olympique de Marseille')).toBe(true);
    // Racing, fights and tennis sessions have no two sides.
    expect(isMatchTitle('Formule 1 : Grand Prix d’Abu Dhabi')).toBe(true);
    expect(isMatchTitle('UFC 310')).toBe(true);
    expect(isMatchTitle('Image du jour : Formule 1')).toBe(false);
    expect(isMatchTitle('Formule 1 : la saison 2026 en revue')).toBe(false);
  });

  it('says whether an event is live, coming or over', () => {
    const at = (offset: number, exact = true) => ({ title: 'A - B', competition: null, status: null, at: now + offset, exact, channel: null });
    expect(sportTiming(at(-HOUR), now)).toBe('live');
    expect(sportTiming(at(2 * HOUR), now)).toBe('upcoming');
    expect(sportTiming(at(-4 * HOUR), now)).toBe('over');
    // An approximate time alone neither says live nor over within the day.
    expect(sportTiming(at(-HOUR, false), now)).toBe('unknown');
    expect(sportTiming({ ...at(-HOUR, false), status: 'live' }, now)).toBe('live');
    expect(sportTiming({ ...at(-30 * HOUR, false), status: 'live' }, now)).toBe('over');
  });
});

describe('matches tonight', () => {
  const live = station('ppv22', 'Live | PSG vs. OM | Ligue 1 | 2026-12-06 | 18:45 (GMT) | 8K EXCLUSIVE | FR: SOCCER PPV 22');
  const later = station('ppv23', 'Next | Lyon vs. Lens | Ligue 1 | 2026-12-06 | 21:00 (GMT) | 8K EXCLUSIVE | FR: SOCCER PPV 23');
  const tomorrow = station('ppv24', 'Next | Nice vs. Brest | Ligue 1 | 2026-12-07 | 21:00 (GMT) | 8K EXCLUSIVE | FR: SOCCER PPV 24');
  const empty = station('ppv25', 'NO EVENT STREAMING NOW - | 8K EXCLUSIVE | FR: SOCCER PPV 25');
  const over = station('ppv26', 'End | Al Hilal FC vs. Diriyah Club | all | 06-12-2026 | 12:00 (GMT) | 8K EXCLUSIVE | FR: SOCCER PPV 26');
  const spanish = station('es1', 'Live | Betis vs. Sevilla | LaLiga | 2026-12-06 | 18:30 (GMT) | 8K EXCLUSIVE | ES: SOCCER PPV 1', { country: 'ES' });
  const bein = station('bein', 'beIN SPORTS 1');
  const tf1 = station('tf1', 'TF1', { theme: 'general' });
  const events = sportEventStations([live, later, tomorrow, empty, over, spanish, bein, tf1], now);
  const schedule = new Map([['bein', [
    { title: 'Le Mag', description: null, startsAt: iso(now - HOUR), endsAt: iso(now + HOUR) },
    { title: 'Premier League : Arsenal - Chelsea', description: null, startsAt: iso(now + HOUR), endsAt: iso(now + 3 * HOUR) },
    { title: 'Ligue 1 : PSG - OM', description: null, startsAt: iso(now - HOUR), endsAt: iso(now + HOUR) },
  ]]]);

  it('keeps event channels only, read once', () => {
    expect(events.map((item) => item.station.id)).toEqual(['ppv22', 'ppv23', 'ppv24', 'ppv25', 'ppv26', 'es1']);
    expect([...deadEventStations(events, now)]).toEqual(['ppv25', 'ppv26']);
  });

  it('offers every match, live first, then those in the viewer\'s languages, from event channels and the sports guide', () => {
    const found = tonightMatches(events, [bein], schedule, now, ['fr']);
    expect(found.map((match) => [match.title, match.live, match.station.id, match.versions.map((version) => version.station.id)])).toEqual([
      // The same match on an event channel and in the guide (whose slot opens an hour before) is one card.
      ['PSG - OM', true, 'ppv22', ['ppv22', 'bein']],
      // Another country's match stays: only the order follows the language.
      ['Betis vs. Sevilla', true, 'es1', ['es1']],
      ['Lyon vs. Lens', false, 'ppv23', ['ppv23']],
      ['Arsenal - Chelsea', false, 'bein', ['bein']],
    ]);
    expect(found[0]!.versions.map((version) => [version.language, version.channel])).toEqual([['fr', 'SOCCER PPV 22'], [null, 'beIN SPORTS 1']]);
    expect(found[2]).toMatchObject({ detail: 'Ligue 1', startsAt: Date.parse('2026-12-06T21:00:00Z'), endsAt: Date.parse('2026-12-07T00:00:00Z') });
    expect(found[3]).toMatchObject({ detail: 'Premier League' });
    expect(tonightMatches(events, [], new Map(), now, ['es']).map((match) => match.station.id)).toEqual(['es1', 'ppv22', 'ppv23']);
  });

  it('leaves out an event channel whose title is not a match', () => {
    const show = sportEventStations([station('ppv40', 'Live | RedZone - Week 14 | NFL | 2026-12-06 | 18:00 (GMT) | 8K EXCLUSIVE | FR: NFL PPV 40'),
      station('ppv41', 'Live | Lens / Monaco | Ligue 1 | 2026-12-06 | 18:30 (GMT) | 8K EXCLUSIVE | FR: SOCCER PPV 41')], now);
    expect(tonightMatches(show, [], new Map(), now, ['FR']).map((match) => match.station.id)).toEqual(['ppv41']);
    const guide = new Map([['bein', [{ title: 'La Premier League sur Canal+', description: null, startsAt: iso(now - HOUR), endsAt: iso(now + HOUR) }]]]);
    expect(tonightMatches([], [bein], guide, now, ['FR'])).toEqual([]);
  });

  it('leaves out an event said live without a time: the word may date from the last synchronization', () => {
    const stale = sportEventStations([station('ppv32', 'Live | Caen vs. Cannes | all | 8K EXCLUSIVE | FR: SOCCER PPV 32')], now);
    expect(stale).toHaveLength(1);
    expect(tonightMatches(stale, [], new Map(), now, ['FR'])).toEqual([]);
  });

  it('reads a catalog a slice at a time with the same result, and stops when asked', async () => {
    const all = [live, later, tomorrow, empty, over, spanish, bein, tf1];
    expect(await sportEventStationsInSlices(all, now, () => true, 3)).toEqual(sportEventStations(all, now));
    expect(await sportEventStationsInSlices(all, now, () => false, 3)).toBeNull();
  });
});
