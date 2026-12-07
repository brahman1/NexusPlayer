import { episodeLine, episodeTitle, episodeTitles } from '../services/episodeNames';

const fr = (text: string) => text;

describe('episode titles', () => {
  it('drops the provider tag, the series name and the numbers the screen already shows', () => {
    expect(episodeTitle('MU - Money Heist - S01E01 - Episode 1', ['Money Heist'], 1, fr)).toBe('Épisode 1');
    expect(episodeTitle('FR| La casa de papel S02E03 Le braquage', ['La casa de papel'], 3, fr)).toBe('Le braquage');
    expect(episodeTitle('Money Heist', ['Money Heist'], 4, fr)).toBe('Épisode 4');
    expect(episodeTitle('Le Grand Final', ['Money Heist'], 9, fr)).toBe('Le Grand Final');
    expect(episodeTitle('Episode 2', [], 2, (_fr, en) => en)).toBe('Episode 2');
  });

  it('numbers the episodes of a season that all carry the same name', () => {
    const season = [1, 2, 3].map((episode_number) => ({ name: 'Money Heist', episode_number }));
    // The page says « La casa de papel »: the provider's other name for the series is not known there.
    expect(episodeTitles(season, ['La casa de papel'], fr)).toEqual(['Épisode 1', 'Épisode 2', 'Épisode 3']);
    expect(episodeTitles([{ name: 'Pilote', episode_number: 1 }, { name: 'Le plan', episode_number: 2 }], ['La casa de papel'], fr)).toEqual(['Pilote', 'Le plan']);
  });
});

it('drops a language tag in brackets too', () => {
  expect(episodeTitle('(DE) - Null sechs neun', ['Skylines'], 1, fr)).toBe('Null sechs neun');
});

it('gives a resume card the numbers and a title of its own only', () => {
  expect(episodeLine('La Casa de Papel', ['La casa de papel', 'La Casa de Papel'], 1, 3, fr)).toBe('S1 E3');
  expect(episodeLine('FR| La casa de papel S02E03 Le braquage', ['La casa de papel'], 2, 3, fr)).toBe('S2 E3 · Le braquage');
  expect(episodeLine('Pilot', [], -1, -1, fr)).toBe('Pilot');
});
