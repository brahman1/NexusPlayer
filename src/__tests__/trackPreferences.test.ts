import { preferredTrack, rememberedTrack, trackChoice, trackDisplayName, trackInLanguage, tracksInLanguageOrder } from '../services/trackPreferences';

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

it('remembers a chosen track by its language, or by its name when it says none, and finds it in the next episode', () => {
  expect(trackChoice({ language: 'fre', label: 'Français' })).toEqual({ language: 'fr' });
  expect(trackChoice({ name: 'Track 2 - [VFF]' })).toEqual({ language: 'fr' });
  expect(trackChoice({ language: 'pl', label: 'Polski' })).toEqual({ language: 'pl' });
  expect(trackChoice({ language: 'und', name: 'Piste 2' })).toEqual({ name: 'Piste 2' });
  const next = [{ id: 1, name: 'Piste 1' }, { id: 2, name: 'Piste 2' }, { id: 3, language: 'fr-FR' }];
  expect(rememberedTrack(next, { language: 'fr' })?.id).toBe(3);
  expect(rememberedTrack(next, { name: 'Piste 2' })?.id).toBe(2);
  expect(rememberedTrack(next, { language: 'ar' })).toBeUndefined();
  expect(rememberedTrack(next, undefined)).toBeUndefined();
});

it('names a track in words the viewer reads, never a code or a placeholder', () => {
  expect(trackDisplayName({ language: 'en', label: '' }, 1, 'fr')).toBe('Anglais');
  expect(trackDisplayName({ language: 'fra' }, 1, 'en')).toBe('French');
  expect(trackDisplayName({ name: 'Track 2 - [VFF]' }, 2, 'fr')).toBe('Français');
  expect(trackDisplayName({ name: 'english' }, 1, 'fr')).toBe('Anglais');
  // The stream's own words are kept.
  expect(trackDisplayName({ name: 'English Stereo 5.1' }, 1, 'fr')).toBe('English Stereo 5.1');
  expect(trackDisplayName({ language: 'und', label: 'unknown' }, 3, 'fr')).toBe('Piste 3');
  expect(trackDisplayName({ name: 'Track 4' }, 4, 'en')).toBe('Track 4');
  expect(trackDisplayName({ language: 'zz' }, 2, 'fr')).toBe('Piste 2');
});
