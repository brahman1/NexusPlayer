import { seasonLabel, versionLabel } from '../screens/MediaDetailScreen';

const tx = (fr: string) => fr;

it('names a version by its language and quality, or by its source', () => {
  expect(versionLabel({ language: 'fr', quality: 'hd', sourceName: 'Source A' }, 'fr')).toMatch(/· HD$/);
  expect(versionLabel({ language: null, quality: null, sourceName: 'Source A' }, 'fr')).toBe('Autre version');
});

it('names the seasons, the specials and unnumbered episodes', () => {
  expect(seasonLabel(2, tx)).toBe('Saison 2');
  expect(seasonLabel(0, tx)).toBe('Épisodes spéciaux');
  expect(seasonLabel(-1, tx)).toBe('Saison inconnue');
});
