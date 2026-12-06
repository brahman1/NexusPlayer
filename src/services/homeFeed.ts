import type { StationGuide } from '../repositories/LiveProgrammeRepository';
import type { LiveStation } from './liveCatalog';

/** A live channel as the home screen shows it: the station and, when the guide knows, now and next. */
export type LiveTile = { station: LiveStation } & StationGuide;

export type HomeLiveRows = {
  /** Favorites first, then what the guide says is on air, then the rest. */
  onNow: LiveTile[];
  /** Sports channels, those with a programme on air first. */
  sport: LiveTile[];
  /** Favorites, then channels watched recently, most recent first. */
  mine: LiveTile[];
  /** Channels of the countries chosen in « Mon univers ». */
  fromHome: LiveTile[];
};

const ROW = 18;
const NONE: ReadonlySet<string> = new Set();

/**
 * Builds the live rows of the home screen from stations already ranked for the user (favorites,
 * languages, interests, habits, countries) and the guide. The ranking is kept inside each group.
 * `hidden` stations are left out: the provider's event channels with nothing on (`NO EVENT STREAMING`)
 * or whose match is over.
 */
export function homeLiveRows(ranked: LiveStation[], guide: ReadonlyMap<string, StationGuide>, countries: readonly string[], hidden = NONE, size = ROW): HomeLiveRows {
  const tile = (station: LiveStation): LiveTile => ({ station, now: guide.get(station.id)?.now ?? null, next: guide.get(station.id)?.next ?? null });
  const tiles = (hidden.size ? ranked.filter((station) => !hidden.has(station.id)) : ranked).map(tile);
  const onAir = (item: LiveTile) => item.now !== null;
  const favorites = tiles.filter((item) => item.station.isFavorite);
  const rest = tiles.filter((item) => !item.station.isFavorite);
  const onNow = [...favorites, ...rest.filter(onAir), ...rest.filter((item) => !onAir(item))].slice(0, size);
  const sports = tiles.filter((item) => item.station.theme === 'sports');
  const sport = [...sports.filter(onAir), ...sports.filter((item) => !onAir(item))].slice(0, size);
  const watched = rest.filter((item) => item.station.lastWatchedAt)
    .sort((a, b) => (b.station.lastWatchedAt ?? '').localeCompare(a.station.lastWatchedAt ?? ''));
  const mine = [...favorites, ...watched].slice(0, size);
  const wanted = new Set(countries);
  const fromHome = wanted.size ? tiles.filter((item) => wanted.has(item.station.country ?? '')).slice(0, size) : [];
  return { onNow, sport, mine, fromHome };
}

/**
 * The live tile the home screen features before the user moves: a programme on air on a favorite,
 * then on a sports channel, then on any channel of the first row.
 */
export function featuredLiveTile(rows: HomeLiveRows): LiveTile | null {
  return rows.onNow.find((item) => item.station.isFavorite && item.now)
    ?? rows.sport.find((item) => item.now)
    ?? rows.onNow.find((item) => item.now)
    ?? null;
}

/** Share of a programme already aired, between 0 and 1. */
export function airedShare(slot: { startsAt: string; endsAt: string }, now: number) {
  const start = Date.parse(slot.startsAt);
  const end = Date.parse(slot.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.min(1, Math.max(0, (now - start) / (end - start)));
}

/** A release year worth showing: some sources give a year still to come that belongs to the title. */
export function plausibleYear(year: number | null | undefined, now = new Date()) {
  return year && year >= 1888 && year <= now.getFullYear() + 1 ? year : null;
}

/** A movie's length as viewers read it: `1 h 52`, `47 min`; nothing when unknown or implausible. */
export function runtimeLabel(seconds: number | null | undefined) {
  if (!seconds || seconds < 60 || seconds > 12 * 3600) return null;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}
