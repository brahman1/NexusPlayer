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
