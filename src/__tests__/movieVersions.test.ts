import { decideMatch } from '../aggregation/matching';
import { processBatch } from '../aggregation/pipeline';
import { fixtureRaw } from '../aggregation/referenceFixtures';
import { aggregationRules } from '../aggregation/rules';
import { versionLabels } from '../services/mediaCopies';

const movie = (name: string, tmdb: string | null, id: string) => processBatch([fixtureRaw({ legacyKind: 'movie', legacyId: id, sourceKind: 'xtream', name, payload: tmdb ? { tmdb } : {} })], aggregationRules).contents[0]!;
const into = (value: ReturnType<typeof movie>) => ({ ...value, id: 'fiche', parentId: null, status: 'unresolved' as const });

describe('one film in two languages', () => {
  it('gives one fiche with two versions when the provider gives both copies the same reference', () => {
    // A made-up film: the French copy carries the translated title, the English one the original.
    const french = movie('FR - Le Phare des brumes (2011)', '424242', 'm1');
    const english = movie('EN - The Fog Lighthouse (2011)', '424242', 'm2');
    expect([french.language, english.language]).toEqual(['fr', 'en']);
    expect(decideMatch(english, into(french), aggregationRules)).toMatchObject({ apply: true, reasons: ['same-provider-reference', 'same-year'] });
    expect(versionLabels([french, english].map((copy) => ({ language: copy.language, quality: copy.quality, sourceName: 'Source' })), 'fr')).toEqual(['Français', 'Anglais']);
  });

  it('keeps apart two copies without a reference, whatever their title: a proposal at most', () => {
    expect(decideMatch(movie('EN - The Fog Lighthouse (2011)', null, 'm3'), into(movie('FR - The Fog Lighthouse (2011)', null, 'm4')), aggregationRules).apply).toBe(false);
  });
});
