import { parseContentSearchIntent } from '../services/contentTaxonomy';
import { ALL_SEARCH_IDEAS, DEFAULT_SEARCH_IDEAS, searchIdeas } from '../services/searchIdeas';

it('offers only searches the app fully understands, in French and in English', () => {
  for (const idea of ALL_SEARCH_IDEAS) for (const text of idea) expect([text, parseContentSearchIntent(text).text]).toEqual([text, '']);
});

it('offers the viewer\'s languages first, then their tastes, then common searches', () => {
  expect(searchIdeas({ themes: [], languages: [] })).toEqual(DEFAULT_SEARCH_IDEAS);
  expect(searchIdeas({ themes: ['sports'], languages: ['ar', 'fr'] }, 5).map(([french]) => french)).toEqual(['chaînes arabes', 'films français', 'football', 'tennis', 'nba']);
});
