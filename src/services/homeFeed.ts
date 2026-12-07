import type { StationGuide } from '../repositories/LiveProgrammeRepository';
import type { LiveStation } from './liveCatalog';

/** A live channel as the home screen shows it: the station and, when the guide knows, now and next. */
export type LiveTile = { station: LiveStation; /** Usually watched at this time of day. */ routine?: boolean } & StationGuide;

export type HomeLiveRows = {
  /**
   * The channels usually watched at this hour first, then favorites, then what the guide says is on air. The
   * channels without a programme come only when there is no guide at all: a row of blank cards says nothing.
   */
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
 * One card per channel name: a provider files the same France 2 in five folders, and a row of five
 * France 2 shows one channel. The first copy, the best ranked, stands for the others.
 */
const oncePerName = (items: LiveTile[]) => {
  const seen = new Set<string>();
  return items.filter(({ station }) => { const name = station.name.trim().toLowerCase(); return !seen.has(name) && Boolean(seen.add(name)); });
};

/**
 * Builds the live rows of the home screen from stations already ranked for the user (favorites,
 * languages, interests, habits, countries) and the guide. The ranking is kept inside each group.
 * `hidden` stations are left out: the provider's event channels with nothing on (`NO EVENT STREAMING`)
 * or whose match is over. `routine` stations, those usually watched at this hour, open the first row.
 */
export function homeLiveRows(ranked: LiveStation[], guide: ReadonlyMap<string, StationGuide>, countries: readonly string[], hidden = NONE, routine = NONE, size = ROW): HomeLiveRows {
  const tile = (station: LiveStation): LiveTile => {
    const entry = guideOf(guide, station);
    return { station, now: entry?.now ?? null, next: entry?.next ?? null, ...(routine.has(station.id) ? { routine: true } : {}) };
  };
  const tiles = (hidden.size ? ranked.filter((station) => !hidden.has(station.id)) : ranked).map(tile);
  const onAir = (item: LiveTile) => item.now !== null;
  const favorites = tiles.filter((item) => item.station.isFavorite);
  const rest = tiles.filter((item) => !item.station.isFavorite);
  const usual = (item: LiveTile) => item.routine === true;
  const blank = guide.size ? [] : rest.filter((item) => !usual(item));
  const onNow = oncePerName([...tiles.filter(usual), ...favorites.filter((item) => !usual(item)), ...rest.filter((item) => !usual(item) && onAir(item)), ...blank]).slice(0, size);
  const sports = tiles.filter((item) => item.station.theme === 'sports');
  const sport = oncePerName([...sports.filter(onAir), ...sports.filter((item) => !onAir(item))]).slice(0, size);
  const watched = rest.filter((item) => item.station.lastWatchedAt)
    .sort((a, b) => (b.station.lastWatchedAt ?? '').localeCompare(a.station.lastWatchedAt ?? ''));
  const mine = [...favorites, ...watched].slice(0, size);
  const wanted = new Set(countries);
  const fromHome = wanted.size ? tiles.filter((item) => wanted.has(item.station.country ?? '')).slice(0, size) : [];
  return { onNow, sport, mine, fromHome };
}

/**
 * The guide of each stream (channel row) rather than of each station: a station's identifier changes when
 * the catalog is read again (after « Mon univers », a synchronization), its streams keep theirs.
 */
export function guideByStream(guide: ReadonlyMap<string, StationGuide>, stations: readonly LiveStation[]) {
  const byStream = new Map<string, StationGuide>();
  for (const station of stations) {
    const entry = guide.get(station.id);
    if (entry) for (const variant of station.variants) byStream.set(variant.id, entry);
  }
  return byStream;
}

/** A station's guide, by its identifier or by one of its streams. */
function guideOf(guide: ReadonlyMap<string, StationGuide>, station: LiveStation) {
  const entry = guide.get(station.id);
  if (entry || !guide.size) return entry;
  for (const variant of station.variants) { const found = guide.get(variant.id); if (found) return found; }
  return undefined;
}

/**
 * The live tile the home screen features before the user moves: a programme on air on the channel
 * usually watched at this hour, then on a favorite, then on a sports channel, then on any channel of the first row.
 * Before the guide is read (`guideRead` false), the same choice without a programme: the channel that will
 * likely be featured once it is, rather than another one for a second.
 */
export function featuredLiveTile(rows: HomeLiveRows, guideRead = true): LiveTile | null {
  const on = (item: LiveTile) => !guideRead || item.now !== null;
  return rows.onNow.find((item) => item.routine && on(item))
    ?? rows.onNow.find((item) => item.station.isFavorite && on(item))
    ?? rows.sport.find(on)
    ?? rows.onNow.find(on)
    ?? null;
}

/** The tile of the featured channel kept by name: its identifier may change when the catalog is read again. */
export function liveTileNamed(rows: HomeLiveRows, name: string): LiveTile | null {
  return [...rows.onNow, ...rows.sport, ...rows.mine, ...rows.fromHome].find((item) => item.station.name === name) ?? null;
}

/** Fewer choices, a faster decision: the home shows this many rows at most. */
export const HOME_ROW_LIMIT = 8;

/**
 * The rows the home shows among those with something in them. `priority` lists them from the most
 * useful; a group (`['moviesForYou', 'moviesFeatured']`) takes its first row present, so a movie row
 * and a series row make the cut whichever kind they are. The rows keep their order on screen.
 */
export function homeRowsShown<K extends string>(present: readonly K[], priority: readonly (K | readonly K[])[], limit = HOME_ROW_LIMIT): ReadonlySet<K> {
  const shown = new Set<K>();
  for (const entry of priority) {
    if (shown.size >= limit) break;
    const key = (typeof entry === 'string' ? [entry as K] : entry as readonly K[]).find((option) => present.includes(option) && !shown.has(option));
    if (key) shown.add(key);
  }
  return shown;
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
  return year && year >= 1888 && year <= now.getFullYear() ? year : null;
}

/** A plot that says nothing yet: an announced title (`TBA`, « À venir »), not one to put forward. */
export function placeholderPlot(plot: string | null | undefined) {
  return /^\s*(?:TBA|TBD|N\/?A|À VENIR|A VENIR|PROCHAINEMENT|COMING SOON|TO BE ANNOUNCED)\s*[.!]*\s*$/i.test(plot ?? '');
}

/** A movie's length as viewers read it: `1 h 52`, `47 min`; nothing when unknown or implausible. */
export function runtimeLabel(seconds: number | null | undefined) {
  if (!seconds || seconds < 60 || seconds > 12 * 3600) return null;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}
