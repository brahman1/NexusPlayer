/**
 * Searches offered before anything is typed, from what the viewer chose in « Mon univers »: their
 * languages first (`chaînes arabes`), then their tastes (`football`), then common ones. Each is a
 * search the app fully understands (genre, language, country, kind), never a title to guess.
 */
type Idea = readonly [french: string, english: string];

const LANGUAGE_IDEAS: Readonly<Record<string, Idea>> = {
  fr: ['films français', 'french movies'], ar: ['chaînes arabes', 'arabic channels'], tr: ['séries turques', 'turkish series'],
  en: ['films anglais', 'english movies'], es: ['films espagnols', 'spanish movies'], de: ['films allemands', 'german movies'],
  it: ['films italiens', 'italian movies'], pt: ['films portugais', 'portuguese movies'],
};
const THEME_IDEAS: Readonly<Record<string, readonly Idea[]>> = {
  sports: [['football', 'football'], ['tennis', 'tennis'], ['nba', 'nba']],
  cinema: [['comédie', 'comedy'], ['thriller', 'thriller']],
  kids: [['jeunesse', 'kids'], ['animation', 'animation']],
  documentary: [['documentaire', 'documentary']],
  news: [['info', 'news']],
  music: [['musique', 'music']],
  entertainment: [['séries', 'series']],
};
export const DEFAULT_SEARCH_IDEAS: readonly Idea[] = [
  ['football', 'football'], ['films français', 'french movies'], ['séries 4K', '4K series'], ['animation', 'animation'],
  ['documentaire', 'documentary'], ['chaînes arabes', 'arabic channels'], ['thriller', 'thriller'], ['comédie', 'comedy'],
];

export function searchIdeas(viewer: { themes: readonly string[]; languages: readonly string[] }, count = 8): Idea[] {
  const ideas = [...viewer.languages.flatMap((code) => LANGUAGE_IDEAS[code] ? [LANGUAGE_IDEAS[code]] : []), ...viewer.themes.flatMap((theme) => THEME_IDEAS[theme] ?? []), ...DEFAULT_SEARCH_IDEAS];
  const seen = new Set<string>();
  return ideas.filter(([french]) => !seen.has(french) && Boolean(seen.add(french))).slice(0, count);
}

/** Every idea the app can offer, for checks. */
export const ALL_SEARCH_IDEAS: readonly Idea[] = [...Object.values(LANGUAGE_IDEAS), ...Object.values(THEME_IDEAS).flat(), ...DEFAULT_SEARCH_IDEAS];
