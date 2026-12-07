import { createKeyValueStore, type KeyValueStore } from '../platform/keyValue';
import type { LiveStation } from '../services/liveCatalog';

/** The channels the home screen showed last, so a cold start shows them before the catalog is read. */
let store: KeyValueStore | null = null;
const storage = () => store ??= createKeyValueStore('nexusplayer.home');
const KEY = 'stations';
/** Enough for the first rows whatever the guide says is on air now; a few hundred kilobytes at most. */
const RANKED = 240;
const PER_THEME = 40;

/**
 * The part of a ranked catalog the home rows can show: the first channels, favorites and those watched,
 * the first sports channels and the first of each country chosen, in their ranked order.
 */
export function homeShortlist(ranked: LiveStation[], countries: readonly string[]) {
  const wanted = new Set(countries);
  const sports = new Set(ranked.filter((station) => station.theme === 'sports').slice(0, PER_THEME));
  const local = new Set([...wanted].flatMap((code) => ranked.filter((station) => station.country === code).slice(0, PER_THEME)));
  return ranked.filter((station, index) => index < RANKED || station.isFavorite || station.lastWatchedAt || sports.has(station) || local.has(station));
}

function stationLike(value: unknown): value is LiveStation {
  const station = value as LiveStation;
  return Boolean(station) && typeof station.id === 'string' && typeof station.name === 'string' && typeof station.searchText === 'string'
    && Array.isArray(station.variants) && station.variants.length > 0
    && station.variants.every((variant) => variant && typeof variant.id === 'string' && typeof variant.playlistId === 'string' && typeof variant.name === 'string');
}

export const homeSnapshot = {
  /** The saved channels if they were saved for the same catalog format (`key`), else none. */
  read(key: string): LiveStation[] {
    try {
      const saved = JSON.parse(storage().getString(KEY) ?? 'null') as { key?: unknown; stations?: unknown } | null;
      if (!saved || saved.key !== key || !Array.isArray(saved.stations) || !saved.stations.every(stationLike)) return [];
      return saved.stations;
    } catch { return []; }
  },
  save(key: string, ranked: LiveStation[], countries: readonly string[]) {
    try { storage().set(KEY, JSON.stringify({ key, stations: homeShortlist(ranked, countries) })); } catch { /* Best effort: the catalog stays authoritative. */ }
  },
  /** After a source is removed: its channels must not come back on the next start. */
  clear() { try { storage().remove(KEY); } catch { /* Nothing saved. */ } },
};
