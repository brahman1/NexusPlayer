import type { LiveStation } from './liveCatalog';

/**
 * A channel and its versions in other languages (beIN Sports 1 · AR · FR · EN): one row in the Direct.
 * The versions stay separate stations, never fallbacks of each other: picking one plays that one.
 */
export type LiveFamily = { key: string; members: LiveStation[] };

/** Above this, a shared name is a generic one (`Sport 1`, `Event 3`), not one channel in several languages. */
export const MAX_FAMILY_VERSIONS = 8;
const QUALITY_RANK: Record<string, number> = { '4k': 4, fhd: 3, hd: 2, sd: 1 };

const keys = new Map<string, string>();
/** The channel the station is a version of: its name (or directory entry), whatever its country or language. */
export function familyKey(station: LiveStation) {
  let key = keys.get(station.id);
  if (key === undefined) {
    try { key = JSON.stringify((JSON.parse(station.id) as unknown[])[1]); } catch { key = station.id; }
    if (keys.size > 200_000) keys.clear();
    keys.set(station.id, key);
  }
  return `${station.theme}:${key}`;
}

/** What tells a version from the others: its language, else its country, else its quality. */
export function versionLabel(station: LiveStation) {
  const variant = station.variants[0];
  return (variant?.language ?? station.country ?? variant?.quality ?? '?').toUpperCase();
}

/**
 * Stations of the same channel in different languages, in the order the list gave them (a family stands
 * where its first version stood). Versions that all read the same, or too many of them, stay one per row.
 */
export function groupLiveFamilies(stations: readonly LiveStation[]): LiveFamily[] {
  const byKey = new Map<string, LiveStation[]>();
  for (const station of stations) {
    const key = familyKey(station);
    const members = byKey.get(key);
    if (members) members.push(station); else byKey.set(key, [station]);
  }
  const families: LiveFamily[] = [];
  const placed = new Set<string>();
  for (const station of stations) {
    const key = familyKey(station);
    if (placed.has(key)) continue;
    const members = byKey.get(key)!;
    const grouped = members.length > 1 && members.length <= MAX_FAMILY_VERSIONS && new Set(members.map(versionLabel)).size > 1;
    if (grouped) { placed.add(key); families.push({ key, members }); }
    else families.push({ key: station.id, members: [station] });
  }
  return families;
}

/**
 * The version a press plays: the one watched last in this family, else the first in the viewer's
 * languages (chosen ones, then the app's), else the best quality, else the first listed.
 */
export function defaultFamilyMember(family: LiveFamily, languages: readonly string[]) {
  const { members } = family;
  if (members.length === 1) return members[0]!;
  const watched = members.filter((member) => member.lastWatchedAt).sort((a, b) => (b.lastWatchedAt ?? '').localeCompare(a.lastWatchedAt ?? ''))[0];
  if (watched) return watched;
  for (const language of languages) {
    const found = members.find((member) => member.variants.some((variant) => variant.language === language));
    if (found) return found;
  }
  const quality = (member: LiveStation) => Math.max(0, ...member.variants.map((variant) => QUALITY_RANK[variant.quality ?? ''] ?? 0));
  return [...members].sort((a, b) => quality(b) - quality(a))[0]!;
}

/** The versions as the row writes them: the one played first, then the others in the viewer's languages. */
export function familyVersionLabels(family: LiveFamily, chosen: LiveStation, languages: readonly string[]) {
  const rank = (station: LiveStation) => station === chosen ? -1 : (() => { const at = languages.indexOf(station.variants[0]?.language ?? ''); return at < 0 ? languages.length : at; })();
  return [...new Set([...family.members].sort((a, b) => rank(a) - rank(b) || versionLabel(a).localeCompare(versionLabel(b))).map(versionLabel))];
}
