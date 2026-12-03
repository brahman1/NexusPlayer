import { distinctTitles, diversify, franchisePrefix, inFranchise, tasteProfile, topTaste, traceWeight, yearCloseness, type ViewingTrace } from '../services/recommendations';

const now = Date.parse('2026-12-01T20:00:00Z');
const trace = (changes: Partial<ViewingTrace>): ViewingTrace => ({ canonicalId: 'c', genres: [], favorite: false, watchedSeconds: 0, completed: false, plays: 1, lastAt: now, ...changes });

describe('local suggestions', () => {
  it('weighs real viewing, completion, replays and favorites, fading with age', () => {
    expect(traceWeight(trace({ watchedSeconds: 120 }), now)).toBe(0);
    const watched = traceWeight(trace({ watchedSeconds: 3600, completed: true }), now);
    expect(watched).toBeGreaterThan(traceWeight(trace({ watchedSeconds: 3600 }), now));
    expect(traceWeight(trace({ watchedSeconds: 3600, completed: true, plays: 3 }), now)).toBeGreaterThan(watched);
    expect(traceWeight(trace({ watchedSeconds: 3600, completed: true, lastAt: now - 45 * 86_400_000 }), now)).toBeCloseTo(watched / 2);
    expect(traceWeight(trace({ favorite: true, lastAt: null }), now)).toBe(3);
  });

  it('learns genres from history, ignores unclassified rows and counts platforms half', () => {
    const taste = tasteProfile([
      trace({ genres: ['action', 'thriller', 'other'], watchedSeconds: 7200, completed: true }),
      trace({ genres: ['action', 'platform:netflix'], watchedSeconds: 5400, completed: true }),
      trace({ genres: ['comedy'], watchedSeconds: 60 }),
    ], ['documentary'], now);
    expect(taste.has('other')).toBe(false);
    expect(taste.has('comedy')).toBe(false);
    expect(taste.get('documentary')).toBe(1);
    expect(taste.get('platform:netflix')!).toBeLessThan(taste.get('action')! / 2);
    expect(topTaste(taste)[0]).toEqual(['action', 1]);
  });

  it('varies a rail instead of filling it with one genre', () => {
    const candidates = [
      { canonicalId: 'a1', genres: ['action'], score: 3 }, { canonicalId: 'a2', genres: ['action'], score: 2.9 },
      { canonicalId: 'a3', genres: ['action'], score: 2.8 }, { canonicalId: 'c1', genres: ['comedy'], score: 2.6 },
    ];
    expect(diversify(candidates, 3).map(c => c.canonicalId)).toEqual(['a1', 'c1', 'a2']);
  });

  it('finds franchise prefixes in any language without grouping generic titles', () => {
    expect(franchisePrefix('harry potter et la chambre des secrets')).toEqual({ prefix: 'harry potter', article: null, ranges: ['harry potter', 'harry and potter'] });
    expect(franchisePrefix('the lord of the rings the two towers')?.prefix).toBe('lord of the rings');
    expect(franchisePrefix('la casa de papel')?.prefix).toBe('casa de papel');
    expect(franchisePrefix('rocky ii')?.prefix).toBe('rocky');
    expect(franchisePrefix('fast furious 7')?.prefix).toBe('fast furious');
    expect(franchisePrefix('fast and furious')?.ranges).toEqual(['fast furious', 'fast and furious']);
    expect(inFranchise('fast and furious 6', franchisePrefix('fast furious 7')!)).toBe(true);
    expect(franchisePrefix('up')).toBeNull();
    expect(franchisePrefix('1917')).toBeNull();
    const matrix = franchisePrefix('the matrix')!;
    expect(inFranchise('the matrix reloaded', matrix)).toBe(true);
    expect(inFranchise('matrix resurrections', matrix)).toBe(true);
    expect(inFranchise('matrixx', matrix)).toBe(false);
  });

  it('keeps one identity per film across languages', () => {
    expect(distinctTitles([
      { key: 'harry potter et le prisonnier d azkaban', year: 2004 }, { key: 'harry potter and the prisoner of azkaban', year: 2004 },
      { key: 'harry potter et la coupe de feu', year: 2005 }, { key: 'kill bill vol 1', year: 2003 }, { key: 'kill bill vol 2', year: 2004 },
    ]).map(item => item.key)).toEqual(['harry potter et le prisonnier d azkaban', 'harry potter et la coupe de feu', 'kill bill vol 1', 'kill bill vol 2']);
  });

  it('prefers close release years', () => {
    expect(yearCloseness(2010, 2012)).toBe(1);
    expect(yearCloseness(2010, 2017)).toBe(0.5);
    expect(yearCloseness(2010, 1990)).toBe(0);
    expect(yearCloseness(null, 2010)).toBe(0);
  });
});
