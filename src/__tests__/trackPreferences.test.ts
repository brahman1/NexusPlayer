import { preferredTrack } from '../services/trackPreferences';

it('matches actual native language tags and VLC track names without inventing tracks', () => {
  const french = { id: 2, language: 'fr-CA', label: 'Français' };
  expect(preferredTrack([{ id: 1, language: 'en' }, french], ['fr'])).toBe(french);
  expect(preferredTrack([{ id: 3, name: 'English Stereo' }, { id: 4, name: 'Arabic' }], ['ar'])?.id).toBe(4);
  expect(preferredTrack([{ name: 'Track 1' }], ['fr'])).toBeUndefined();
  expect(preferredTrack([{ name: 'French' }], ['original'])).toBeUndefined();
  expect(preferredTrack([{ language: 'en' }], ['fr'])).toBeUndefined();
});
