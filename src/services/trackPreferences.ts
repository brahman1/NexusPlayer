import { localize, type AppLanguage } from '../i18n';
import type { TrackChoice } from '../storage/experience';
import { localizedLanguageName } from './channelPresentation';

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

// Names a stream gives a track when it says nothing: an undetermined language, `Track 2`.
const PLACEHOLDER = /^(?:und|unknown|undefined|null|none|default|mis|zxx|qaa|disable|disabled)$/i;
const NUMBERED = /^(?:track|piste|audio|subtitles?|sous-titres?)\s*\d+$/i;
// VLC names a track `Track 1 - [English]`: the words in brackets are the useful part.
const VLC_NAME = /^(?:track|piste)\s*\d+\s*-\s*\[(.+)\]$/i;

/** The language named by a code such as `fr`, `fra` or `en-US`, or null when the code is not a known language. */
function languageNameOfCode(code: string, language: AppLanguage) {
  const base = code.toLowerCase().split(/[-_]/)[0]!;
  const known = Object.keys(ALIASES).find((key) => ALIASES[key]!.includes(base)) ?? base;
  const name = localizedLanguageName(known, language);
  return name.toLowerCase() === known ? null : name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * A name the viewer can read for an audio or subtitle track: its own name when the stream gives one,
 * the language when only a code is known (`en` → Anglais), else `Piste 2` from its place in the list.
 */
export function trackDisplayName(track: LanguageTrack, position: number, language: AppLanguage) {
  const raw = (track.name || track.label || '').trim();
  const name = VLC_NAME.exec(raw)?.[1]?.trim() ?? raw;
  if (name && !PLACEHOLDER.test(name) && !NUMBERED.test(name)) {
    // A code (`en`, `VF`) or a language word (`english`) reads in the viewer's language.
    const languageLike = /^[a-z]{2,3}(?:[-_][a-z0-9]{2,4})?$/i.test(name) || Object.values(ALIASES).some((aliases) => aliases.includes(name.toLowerCase()));
    return (languageLike ? languageNameOfCode(name, language) : null) ?? name;
  }
  const code = track.language?.trim();
  const fromCode = code && !PLACEHOLDER.test(code) ? languageNameOfCode(code, language) : null;
  return fromCode ?? localize(language, `Piste ${position}`, `Track ${position}`);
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

/**
 * A track list as the viewer reads it: the tracks in their languages first, the first language marked
 * (`VF` for a French soundtrack, the code otherwise), each with a readable name.
 */
export function trackListing<T extends LanguageTrack>(tracks: T[], languages: string[], language: AppLanguage, subtitles = false) {
  const preferred = languages.find((choice) => choice !== 'original' && choice !== 'off');
  const mark = preferred === 'fr' && !subtitles ? 'VF' : preferred?.toUpperCase() ?? null;
  return tracksInLanguageOrder(tracks, languages).map((track) => ({
    track, label: trackDisplayName(track, tracks.indexOf(track) + 1, language), mark: preferred && trackInLanguage(track, preferred) ? mark : null,
  }));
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
