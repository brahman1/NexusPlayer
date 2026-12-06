import type { SearchResult } from '../repositories/DiscoveryRepository';
import { airingLabel } from '../services/airingTime';
import { groupSearchResults, rankSearchResults, SEARCH_GROUP_SIZE, titleMatch, typedForms, type SearchCandidateResult, type SearchSignals } from '../services/searchRanking';

const item = (kind: SearchResult['kind'], title: string, signals: SearchSignals = {}, extra: Partial<SearchResult> = {}): SearchCandidateResult =>
  ({ id: `${kind}:${title}:${JSON.stringify(signals)}`, kind, title, subtitle: null, signals, ...extra });
const titles = (results: SearchResult[]) => results.map((result) => `${result.kind}:${result.title}`);

describe('search relevance', () => {
  it('rates the exact title, then a title starting with the typed words, then a title carrying them', () => {
    expect(titleMatch('avatar', 'Avatar')).toBe(100);
    expect(titleMatch('avatar', 'Avatar 2')).toBeGreaterThan(titleMatch('avatar', 'Avatar : la voie de l\'eau'));
    expect(titleMatch('avatar', 'Avatar : la voie de l\'eau')).toBeGreaterThan(titleMatch('avatar', 'Le dernier maître de l\'air : Avatar'));
    expect(titleMatch('avatar', 'Le dernier maître de l\'air : Avatar')).toBeGreaterThan(0);
    // Found through a source name only.
    expect(titleMatch('money heist', 'La casa de papel')).toBe(0);
  });

  it('reads titles typed without their spaces, punctuation, small words or plus sign', () => {
    expect(titleMatch('spiderman', 'Spider-Man')).toBeGreaterThanOrEqual(96);
    expect(titleMatch('fast and furious', 'Fast & Furious')).toBeGreaterThanOrEqual(95);
    expect(titleMatch('canal plus', 'CANAL+')).toBe(100);
    expect(titleMatch('canal', 'CANAL+')).toBeGreaterThanOrEqual(98);
    expect(titleMatch('walking de', 'The Walking Dead')).toBeGreaterThanOrEqual(80);
    expect(typedForms('canal plus sport')).toEqual([['canal', 'plus', 'sport'], ['canal+', 'sport']]);
    // A title starting with `plus` keeps it.
    expect(typedForms('plus belle la vie')).toEqual([['plus', 'belle', 'la', 'vie']]);
  });

  it('puts the title most sources carry, favorites and what was watched first among equals', () => {
    expect(titles(rankSearchResults('dune', [item('movie', 'Dune', { copies: 1 }), item('movie', 'Dune', { copies: 14 })])).length).toBe(2);
    const ranked = rankSearchResults('dune', [item('movie', 'Dune Devils'), item('movie', 'Dune : deuxième partie', { copies: 14 }), item('movie', 'Dune', { copies: 1 }), item('movie', 'Dune Drifter', { favorite: true })]);
    expect(titles(ranked)).toEqual(['movie:Dune Drifter', 'movie:Dune : deuxième partie', 'movie:Dune', 'movie:Dune Devils']);
  });

  it('shows one card per channel name, the one of the viewer\'s countries', () => {
    const ranked = rankSearchResults('eurosport', [item('channel', 'EUROSPORT 1', { copies: 1 }, { subtitle: 'Allemagne' }), item('channel', 'EUROSPORT 1', { copies: 2, preferred: true }),
      item('channel', 'Eurosport 1', { copies: 1 }, { subtitle: 'Italie' }), item('channel', 'EUROSPORT 2', { preferred: true })]);
    expect(ranked.map((result) => [result.title, result.subtitle])).toEqual([['EUROSPORT 1', null], ['EUROSPORT 2', null]]);
  });

  it('puts a channel before a film at equal relevance, but a channel named after a film or series after it', () => {
    expect(titles(rankSearchResults('arte', [item('movie', 'Arte'), item('channel', 'ARTE')]))).toEqual(['channel:ARTE', 'movie:Arte']);
    const ranked = rankSearchResults('harry potter', [item('channel', 'HARRY POTTER', { preferred: true }), item('movie', 'Harry Potter à l\'école des sorciers', { copies: 13 }),
      item('movie', 'Harry Potter et la Chambre des secrets', { copies: 12 })]);
    expect(titles(ranked)[2]).toBe('channel:HARRY POTTER');
  });

  it('comes to the genre asked for after titles, and leaves out episodes found only through their series', () => {
    const ranked = rankSearchResults('lupin', [item('movie', 'Les Aventures', { intentOnly: true, copies: 4 }), item('episode', 'Chapitre 1', { parent: 'lupin' }),
      item('series', 'Lupin', { canonical: 'lupin', copies: 13 }), item('episode', 'Lupin et la reine', { parent: 'lupin' })]);
    expect(titles(ranked)).toEqual(['series:Lupin', 'episode:Lupin et la reine', 'movie:Les Aventures']);
  });

  it('puts a programme on air now, then one starting soon, before later airings', () => {
    const now = Date.parse('2026-12-06T20:00:00Z');
    const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
    const ranked = rankSearchResults('psg', [item('programme', 'PSG - OM', {}, { startsAt: at(20) }), item('programme', 'PSG - OM', {}, { startsAt: at(1) }),
      item('programme', 'PSG - OM', {}, { startsAt: at(-1), endsAt: at(1) })], now);
    expect(ranked.map((result) => result.startsAt)).toEqual([at(-1), at(1), at(20)]);
  });

  it('keeps a row of each kind short and orders the rows by their best result', () => {
    const many = Array.from({ length: 30 }, (_, index) => item('channel', `TF1 ${index}`));
    const ranked = rankSearchResults('tf1', [...many, item('movie', 'TF1', { copies: 3 })]);
    expect(ranked.filter((result) => result.kind === 'channel')).toHaveLength(SEARCH_GROUP_SIZE.channel);
    expect(groupSearchResults(ranked).map((group) => group.kind)).toEqual(['movie', 'channel']);
  });
});

describe('matches in search', () => {
  const now = Date.parse('2026-12-06T19:00:00Z');
  it('reads event channels as the match, leaves empty slots out and puts a live match before one over', () => {
    const ranked = rankSearchResults('psg', [
      item('channel', 'NO EVENT STREAMING NOW - | 8K EXCLUSIVE | FR: DAZN PPV 48'),
      item('channel', 'FÜCHSE BERLIN - PSG | Thu 03 Dec 18:35 CET (NO) | 8K EXCLUSIVE | NO: TV2 PLAY PPV 8'),
      item('channel', 'Live | PSG vs. OM | Ligue 1 | 2026-12-06 | 18:45 (GMT) | 8K EXCLUSIVE | FR: SOCCER PPV 22'),
    ], now);
    expect(ranked.map((result) => [result.title, result.subtitle])).toEqual([['PSG vs. OM', 'Ligue 1 · SOCCER PPV 22'], ['FÜCHSE BERLIN - PSG', 'TV2 PLAY PPV 8']]);
    expect(ranked[0]).toMatchObject({ startsAt: '2026-12-06T18:45:00.000Z', endsAt: '2026-12-06T21:45:00.000Z' });
    expect(airingLabel(Date.parse(ranked[1]!.startsAt!), Date.parse(ranked[1]!.endsAt!), now, 'fr')).toBe('Terminé');
  });

  it('does not say live from a state word without a time', () => {
    const [stale] = rankSearchResults('caen', [item('channel', 'Live | Caen vs. Cannes | all | 8K EXCLUSIVE | FR: SOCCER PPV 32')], now);
    expect(stale).toMatchObject({ title: 'Caen vs. Cannes', subtitle: 'SOCCER PPV 32' });
    expect(stale?.startsAt).toBeUndefined();
  });

  it('finds a team on either side of a replay, the latest first', () => {
    const ranked = rankSearchResults('psg', [item('movie', 'PSG - Lens 26.08'), item('movie', 'Bayern Munchen - PSG 26.11'), item('movie', 'Auxerre - PSG 06.12')], now);
    expect(titles(ranked)).toEqual(['movie:Auxerre - PSG 06.12', 'movie:Bayern Munchen - PSG 26.11', 'movie:PSG - Lens 26.08']);
  });
});

describe('airing time', () => {
  const now = new Date(2026, 11, 6, 20, 0).getTime();
  it('says on air, then the time today, tomorrow or the weekday', () => {
    expect(airingLabel(now - 60_000, now + 60_000, now, 'fr')).toBe('En direct');
    expect(airingLabel(new Date(2026, 11, 6, 21, 5).getTime(), null, now, 'fr')).toBe('21:05');
    expect(airingLabel(new Date(2026, 11, 7, 9, 0).getTime(), null, now, 'en')).toBe('Tomorrow 09:00');
    expect(airingLabel(new Date(2026, 11, 9, 18, 30).getTime(), null, now, 'fr')).toBe('mer. 18:30');
    expect(airingLabel(now - 3 * 3_600_000, now - 60_000, now, 'en')).toBe('Ended');
  });
});
