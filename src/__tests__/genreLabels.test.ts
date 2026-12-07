import { localizedGenres } from '../services/genreLabels';

describe('genres as the viewer reads them', () => {
  it('translates the provider words and keeps each genre once', () => {
    expect(localizedGenres('Adventure, Krimi, Drame, Drama', 'fr', 5)).toEqual(['Aventure', 'Policier', 'Drame']);
    expect(localizedGenres('Abenteuer / Science-Fiction', 'en')).toEqual(['Adventure', 'Science fiction']);
    // Unknown words stay as written; nothing for no genre.
    expect(localizedGenres('Biopic, Comédie', 'fr')).toEqual(['Biopic', 'Comédie']);
    expect(localizedGenres(null, 'fr')).toEqual([]);
    expect(localizedGenres('Action, Comedy, Drama, Horror', 'fr')).toHaveLength(3);
  });
});
