import type { TrackChoice } from '../storage/experience';

type LanguageTrack = { language?: string; name?: string; label?: string };
const ALIASES: Record<string, string[]> = {
  fr: ['fr', 'fra', 'fre', 'french', 'français', 'francais', 'vf', 'vff', 'vfq'], en: ['en', 'eng', 'english', 'anglais'],
  ar: ['ar', 'ara', 'arabic', 'arabe', 'العربية'], es: ['es', 'spa', 'spanish', 'español'],
  de: ['de', 'deu', 'ger', 'german', 'deutsch'], it: ['it', 'ita', 'italian', 'italiano'],
  pt: ['pt', 'por', 'portuguese'], tr: ['tr', 'tur', 'turkish', 'türkçe'], ru: ['ru', 'rus', 'russian'], hi: ['hi', 'hin', 'hindi'],
};

/** Whether a track is in the given language, by its declared language or the words of its name. */
export function trackInLanguage(track: LanguageTrack, language: string) {
  if (language === 'original' || language === 'off') return false;
  const aliases = ALIASES[language] ?? [language];
  const explicit = track.language?.toLowerCase().split(/[-_]/)[0];
  if (explicit && aliases.includes(explicit)) return true;
  const tokens = `${track.name ?? ''} ${track.label ?? ''}`.toLowerCase().split(/[^\p{L}]+/u);
  return aliases.some((alias) => tokens.includes(alias));
}

/** The tracks in the user's languages first, in the order of those languages, then the others as the stream lists them. */
export function tracksInLanguageOrder<T extends LanguageTrack>(tracks: T[], languages: string[]): T[] {
  const rank = (track: T) => {
    const index = languages.findIndex((language) => trackInLanguage(track, language));
    return index < 0 ? languages.length : index;
  };
  return tracks
    .map((track, index) => ({ track, index, rank: rank(track) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.track);
}

export function preferredTrack<T extends LanguageTrack>(tracks: T[], languages: string[]): T | undefined {
  for (const language of languages) {
    // "Original" cannot be inferred from a country or a movie title. Keep the
    // stream's default unless the provider actually marks an original track.
    if (language === 'original') return undefined;
    const found = tracks.find((track) => trackInLanguage(track, language));
    if (found) return found;
  }
  return undefined;
}

/** What to remember of a track the viewer chose: its language when it says one, else its name. */
export function trackChoice(track: LanguageTrack): TrackChoice {
  const explicit = track.language?.toLowerCase().split(/[-_]/)[0];
  const known = Object.keys(ALIASES);
  const language = known.find((code) => explicit && ALIASES[code]!.includes(explicit))
    ?? known.find((code) => trackInLanguage({ name: track.name, label: track.label }, code))
    ?? (explicit && explicit !== 'und' ? explicit : undefined);
  const name = track.name || track.label;
  return language ? { language } : name ? { name } : {};
}

/** The track matching a choice remembered for the series, if this episode has one. */
export function rememberedTrack<T extends LanguageTrack>(tracks: T[], choice: TrackChoice | undefined): T | undefined {
  if (choice?.language) return tracks.find((track) => trackInLanguage(track, choice.language!));
  return choice?.name ? tracks.find((track) => (track.name || track.label) === choice.name) : undefined;
}
