type LanguageTrack = { language?: string; name?: string; label?: string };
const ALIASES: Record<string, string[]> = {
  fr: ['fr', 'fra', 'fre', 'french', 'français', 'francais'], en: ['en', 'eng', 'english', 'anglais'],
  ar: ['ar', 'ara', 'arabic', 'arabe', 'العربية'], es: ['es', 'spa', 'spanish', 'español'],
  de: ['de', 'deu', 'ger', 'german', 'deutsch'], it: ['it', 'ita', 'italian', 'italiano'],
  pt: ['pt', 'por', 'portuguese'], tr: ['tr', 'tur', 'turkish', 'türkçe'], ru: ['ru', 'rus', 'russian'], hi: ['hi', 'hin', 'hindi'],
};

export function preferredTrack<T extends LanguageTrack>(tracks: T[], languages: string[]): T | undefined {
  for (const language of languages) {
    // "Original" cannot be inferred from a country or a movie title. Keep the
    // stream's default unless the provider actually marks an original track.
    if (language === 'original') return undefined;
    const aliases = ALIASES[language] ?? [language];
    const found = tracks.find((track) => {
      const explicit = track.language?.toLowerCase().split(/[-_]/)[0];
      if (explicit && aliases.includes(explicit)) return true;
      const tokens = `${track.name ?? ''} ${track.label ?? ''}`.toLowerCase().split(/[^\p{L}]+/u);
      return aliases.some((alias) => tokens.includes(alias));
    });
    if (found) return found;
  }
  return undefined;
}
