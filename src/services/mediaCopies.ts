import { localize, type AppLanguage } from '../i18n';
import { localizedLanguageName } from './channelPresentation';

/** One copy of a movie or an episode: the same title from another provider entry or source. */
export type MediaCopy = { legacyId: string; language: string | null; quality: string | null; sourceName: string };

/**
 * "VF · HD": what tells two copies of a title apart, as the provider declares it. A copy that declares
 * neither is « Autre version », not the name of the subscription it comes from (« Mon abonnement »).
 */
export function versionLabel(version: Pick<MediaCopy, 'language' | 'quality' | 'sourceName'>, language: AppLanguage) {
  return [version.language ? localizedLanguageName(version.language, language) : null, version.quality?.toUpperCase()].filter(Boolean).join(' · ')
    || localize(language, 'Autre version', 'Other version');
}

/** One label per version, told apart when two read the same: by their source, else by number (« Allemand 2 »). */
export function versionLabels(versions: readonly Pick<MediaCopy, 'language' | 'quality' | 'sourceName'>[], language: AppLanguage) {
  const base = versions.map((version) => versionLabel(version, language));
  const repeated = (labels: string[], label: string) => labels.filter((other) => other === label).length > 1;
  const sourced = base.map((label, index) => {
    const source = versions[index]!.sourceName;
    // The source tells them apart only when the others with this label come from another one.
    const sameLabel = versions.filter((_, other) => base[other] === label);
    const ownSource = sameLabel.filter((other) => other.sourceName === source).length === 1;
    return sameLabel.length > 1 && ownSource && source && source !== label ? `${label} · ${source}` : label;
  });
  const seen = new Map<string, number>();
  return sourced.map((label) => {
    if (!repeated(sourced, label)) return label;
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    return count === 1 ? label : `${label} ${count}`;
  });
}

/** Three copies of a title are tried at most, so a title missing everywhere does not loop. */
export const MAX_MEDIA_COPIES = 3;
/** The next copy to open when one cannot play: the first not tried yet, in the order the copies are ranked. */
export function nextCopy<T extends Pick<MediaCopy, 'legacyId'>>(copies: readonly T[], tried: ReadonlySet<string>): T | null {
  if (tried.size >= MAX_MEDIA_COPIES) return null;
  return copies.find((copy) => !tried.has(copy.legacyId)) ?? null;
}

/** The line shown when playback moves to another copy; a copy known only by its source is "another version". */
export function copySwitchNotice(failed: MediaCopy | null, next: MediaCopy, language: AppLanguage) {
  const name = (copy: MediaCopy | null) => copy ? [copy.language ? localizedLanguageName(copy.language, language) : null, copy.quality?.toUpperCase()].filter(Boolean).join(' · ') || null : null;
  const from = name(failed) ?? localize(language, 'Cette version', 'This version');
  const to = name(next);
  return to
    ? localize(language, `${from} indisponible, passage en ${to}`, `${from} unavailable, switching to ${to}`)
    : localize(language, `${from} indisponible, passage à une autre version`, `${from} unavailable, switching to another version`);
}
