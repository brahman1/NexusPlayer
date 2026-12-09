import type { LiveStation } from '../services/liveCatalog';
import { matchTeams, orderVersions, sportEventStations, tonightMatches, type MatchVersion } from '../services/sportEvents';
import { isKnownTeam, knownTeamCount, teamKey } from '../services/sportTeams';
import { refreshIntervalHours } from '../services/sourceSyncPolicy';
import type { Playlist } from '../types/domain';

const now = Date.parse('2026-12-06T19:00:00Z');
const station = (id: string, name: string, language: string | null = null): LiveStation => ({
  id, name, network: null, theme: 'sports', country: null, logoUrl: null, searchText: id, sortKey: id, isFavorite: false, lastWatchedAt: null,
  variants: [{ id: `${id}-v`, playlistId: 's', sourceName: '', categoryName: '', name, tvgId: null, tvgName: null, logoUrl: null, country: null, language, isFavorite: false, lastWatchedAt: null, quality: 'hd', distinctEdition: false } as never],
});

describe('the list of teams', () => {
  it('reads one team under its Latin names, short forms and Arabic name', () => {
    expect(new Set(['PSG', 'Paris SG', 'Paris Saint-Germain', 'باريس سان جيرمان'].map(teamKey)).size).toBe(1);
    expect(new Set(['OM', 'Marseille', 'Olympique de Marseille', 'مرسيليا'].map(teamKey)).size).toBe(1);
    expect(new Set(['FC Barcelona', 'Barça', 'Barcelone', 'برشلونة'].map(teamKey)).size).toBe(1);
    expect(knownTeamCount()).toBeGreaterThan(300);
  });

  it('keeps apart two clubs of close names, and a youth side from its seniors', () => {
    expect(teamKey('Al Ahli')).not.toBe(teamKey('Al Ahly'));
    expect(teamKey('الأهلي')).toBe(teamKey('Al Ahly'));
    expect(teamKey('France U21')).not.toBe(teamKey('France'));
    expect(teamKey('PSG')).not.toBe(teamKey('Paris FC'));
  });

  it('leaves an unknown side as written, still comparable', () => {
    expect(isKnownTeam('Northbridge Rovers')).toBe(false);
    expect(teamKey('Northbridge Rovers FC')).toBe(teamKey('NORTHBRIDGE ROVERS'));
    expect(matchTeams('Ligue 1 : Marseille - PSG')).toBe(matchTeams('PSG vs. OM'));
  });
});

describe('matches of the day', () => {
  const french = station('fr1', 'Live | PSG vs. OM | Ligue 1 | 2026-12-06 | 18:45 (GMT) | 8K EXCLUSIVE | FR: SOCCER PPV 1');
  const arabic = station('ar1', 'Live | باريس سان جيرمان - مرسيليا | 2026-12-06 | 18:45 (GMT) | AR: SOCCER PPV 1');
  const spanish = station('es1', 'Live | Paris SG vs. Marseille | Ligue 1 | 2026-12-06 | 18:50 (GMT) | ES: SOCCER PPV 1');
  const unknown = station('en1', 'Next | Northbridge Rovers vs. Eastvale United | County Cup | 2026-12-06 | 21:30 (GMT) | UK: SOCCER PPV 2');
  const events = sportEventStations([french, arabic, spanish, unknown], now);

  it('gives the same match in French, Arabic and Spanish one card with three versions, the viewer’s language first', () => {
    const [match, other] = tonightMatches(events, [], new Map(), now, ['ar', 'fr']);
    expect(match!.versions.map((version) => [version.language, version.station.id])).toEqual([['ar', 'ar1'], ['fr', 'fr1'], ['es', 'es1']]);
    expect(match!.station.id).toBe('ar1');
    expect(match!.live).toBe(true);
    // A match between teams the list does not know stays, on its own card.
    expect(other).toMatchObject({ title: 'Northbridge Rovers vs. Eastvale United', live: false, detail: 'County Cup' });
    expect(other!.versions.map((version) => version.language)).toEqual(['en']);
  });

  it('keeps two kick-offs more than half an hour apart as two matches', () => {
    const replay = station('fr2', 'Next | PSG vs. OM | Ligue 1 | 2026-12-06 | 21:00 (GMT) | FR: SOCCER PPV 3');
    expect(tonightMatches(sportEventStations([french, replay], now), [], new Map(), now, ['fr'])).toHaveLength(2);
  });

  it('orders the versions by the viewer’s languages, then the others, unknown last', () => {
    const version = (language: string | null, channel: string): MatchVersion => ({ station: station(channel, channel), language, channel });
    expect(orderVersions([version(null, 'x'), version('es', 'b'), version('fr', 'c'), version('ar', 'd')], ['fr']).map((item) => item.channel)).toEqual(['c', 'd', 'b', 'x']);
  });
});

describe('refreshing the channels', () => {
  const source = { sourceKind: 'xtream' } as Playlist;
  it('comes every 3 hours for channels alone, at the viewer’s pace otherwise, never when turned off', () => {
    expect(refreshIntervalHours(source, 12, true)).toBe(3);
    expect(refreshIntervalHours(source, 12, false)).toBe(12);
    expect(refreshIntervalHours(source, 1, true)).toBe(1);
    expect(refreshIntervalHours(source, 0, true)).toBe(0);
    expect(refreshIntervalHours({ sourceKind: 'm3u-url' } as Playlist, 12, true)).toBe(12);
  });
});
