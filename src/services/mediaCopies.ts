import { localizedLanguageName } from './channelPresentation';

/** One copy of a movie or an episode: the same title from another provider entry or source. */
export type MediaCopy = { legacyId: string; language: string | null; quality: string | null; sourceName: string };

/** "VF · HD": what tells two copies of a title apart, as the provider declares it. */
export function versionLabel(version: Pick<MediaCopy, 'language' | 'quality' | 'sourceName'>, language: 'fr' | 'en') {
  return [version.language ? localizedLanguageName(version.language, language) : null, version.quality?.toUpperCase()].filter(Boolean).join(' · ') || version.sourceName;
}

/** Three copies of a title are tried at most, so a title missing everywhere does not loop. */
export const MAX_MEDIA_COPIES = 3;
/** The next copy to open when one cannot play: the first not tried yet, in the order the copies are ranked. */
export function nextCopy<T extends Pick<MediaCopy, 'legacyId'>>(copies: readonly T[], tried: ReadonlySet<string>): T | null {
  if (tried.size >= MAX_MEDIA_COPIES) return null;
  return copies.find((copy) => !tried.has(copy.legacyId)) ?? null;
}

/** The line shown when playback moves to another copy; a copy known only by its source is "another version". */
export function copySwitchNotice(failed: MediaCopy | null, next: MediaCopy, language: 'fr' | 'en') {
  const name = (copy: MediaCopy | null) => copy ? [copy.language ? localizedLanguageName(copy.language, language) : null, copy.quality?.toUpperCase()].filter(Boolean).join(' · ') || null : null;
  const from = name(failed) ?? (language === 'fr' ? 'Cette version' : 'This version');
  const to = name(next);
  if (language === 'fr') return to ? `${from} indisponible, passage en ${to}` : `${from} indisponible, passage à une autre version`;
  return to ? `${from} unavailable, switching to ${to}` : `${from} unavailable, switching to another version`;
}
