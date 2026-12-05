import { describeImportActivity, importActivity } from '../services/importActivity';
import { topFacets } from '../screens/WelcomeWorldScreen';

jest.mock('../repositories/ContentPreferencesRepository', () => ({ ContentPreferencesRepository: jest.fn() }));
jest.mock('../storage/experience', () => ({ experience: { get: jest.fn(), set: jest.fn() } }));

const tx = (fr: string) => fr;

test('shows the most present facets, keeping what was already chosen', () => {
  const facets = [{ code: 'fr', count: 900 }, { code: 'ar', count: 500 }, { code: 'en', count: 300 }];
  expect(topFacets(facets, ['pt'], 2)).toEqual([{ code: 'pt', count: 0 }, { code: 'fr', count: 900 }]);
  expect(topFacets(facets, [], 2).map((facet) => facet.code)).toEqual(['fr', 'ar']);
});

test('says how far the background import has come, and forgets it once done', () => {
  const seen: (string | null)[] = [];
  const stop = importActivity.subscribe(() => seen.push(describeImportActivity(importActivity.get(), 'fr', tx)));
  importActivity.set({ stage: 'movies', channels: 4210, movies: 0, series: 0 });
  importActivity.set({ stage: 'series', channels: 4210, movies: 12000, series: 0 });
  importActivity.set({ stage: 'done', channels: 4210, movies: 12000, series: 800 });
  stop();
  expect(seen[0]).toMatch(/^4\s210 chaînes prêtes · films en cours d’ajout…$/);
  expect(seen[1]).toMatch(/12\s000 films prêts · séries/);
  expect(seen[2]).toBeNull();
});
