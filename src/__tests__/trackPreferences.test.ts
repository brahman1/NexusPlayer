import { preferredTrack, trackInLanguage, tracksInLanguageOrder } from '../services/trackPreferences';

it('matches actual native language tags and VLC track names without inventing tracks', () => {
  const french = { id: 2, language: 'fr-CA', label: 'Français' };
  expect(preferredTrack([{ id: 1, language: 'en' }, french], ['fr'])).toBe(french);
  expect(preferredTrack([{ id: 3, name: 'English Stereo' }, { id: 4, name: 'Arabic' }], ['ar'])?.id).toBe(4);
  expect(preferredTrack([{ name: 'Track 1' }], ['fr'])).toBeUndefined();
  expect(preferredTrack([{ name: 'French' }], ['original'])).toBeUndefined();
  expect(preferredTrack([{ language: 'en' }], ['fr'])).toBeUndefined();
});

it('lists the tracks in the user languages first, keeping the stream order otherwise', () => {
  const tracks = [{ id: 1, name: 'English' }, { id: 2, name: 'Arabic' }, { id: 3, name: 'VF' }, { id: 4, language: 'fr' }];
  expect(tracksInLanguageOrder(tracks, ['fr', 'ar']).map((track) => track.id)).toEqual([3, 4, 2, 1]);
  expect(tracksInLanguageOrder(tracks, ['original']).map((track) => track.id)).toEqual([1, 2, 3, 4]);
  expect(trackInLanguage({ name: 'VFF 5.1' }, 'fr')).toBe(true);
  expect(trackInLanguage({ name: 'Off' }, 'off')).toBe(false);
});
