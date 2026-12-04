import type { GuideSlot } from '../repositories/LiveProgrammeRepository';
import type { LiveStation } from './liveCatalog';

/**
 * "Tonight": from 18:00 (or now, if later) to midnight. Late in the evening it is the next three
 * hours, so the list is never a few minutes long.
 */
export function tonightWindow(now = new Date()) {
  const evening = new Date(now); evening.setHours(18, 0, 0, 0);
  const midnight = new Date(now); midnight.setHours(24, 0, 0, 0);
  const from = now > evening ? now : evening;
  const to = midnight.getTime() - from.getTime() < 3 * 3_600_000 ? new Date(from.getTime() + 3 * 3_600_000) : midnight;
  return { from, to };
}

export type TonightItem = { station: LiveStation; slot: GuideSlot };

/**
 * Tonight's programmes, by start time and, at the same time, in the stations' order (favorites
 * and the user's choices first). A programme already on air at `from` is kept: it can be joined.
 */
export function tonightProgrammes(stations: LiveStation[], schedule: ReadonlyMap<string, GuideSlot[]>, from: Date, to: Date): TonightItem[] {
  const rank = new Map(stations.map((station, index) => [station.id, index]));
  const start = from.toISOString();
  const end = to.toISOString();
  return stations.flatMap((station) => (schedule.get(station.id) ?? [])
    .filter((slot) => slot.startsAt < end && slot.endsAt > start)
    .map((slot) => ({ station, slot })))
    .sort((a, b) => Math.max(Date.parse(a.slot.startsAt), from.getTime()) - Math.max(Date.parse(b.slot.startsAt), from.getTime())
      || rank.get(a.station.id)! - rank.get(b.station.id)!);
}

/** Position and width of a programme in a guide lane starting at `windowStart`. */
export function laneLayout(slot: { startsAt: string; endsAt: string }, windowStart: number, windowEnd: number, pixelsPerMinute: number) {
  const start = Math.max(Date.parse(slot.startsAt), windowStart);
  const end = Math.min(Date.parse(slot.endsAt), windowEnd);
  return { left: Math.max(0, (start - windowStart) / 60_000 * pixelsPerMinute), width: Math.max(0, (end - start) / 60_000 * pixelsPerMinute) };
}

/**
 * The channels a remote steps through with up and down while watching: the user's favorites when
 * watching one of them, otherwise the provider folder of the channel (as in the source's own list),
 * otherwise the whole list. It wraps around at both ends.
 */
export type ZapScope = { kind: 'favorites' | 'folder' | 'all'; folder?: string; stations: LiveStation[] };

export function zapScope(stations: LiveStation[], current: LiveStation): ZapScope {
  if (current.isFavorite) {
    const favorites = stations.filter((station) => station.isFavorite);
    if (favorites.length > 1) return { kind: 'favorites', stations: favorites };
  }
  const folder = current.variants[0]?.categoryName;
  if (folder) {
    const playlist = current.variants[0]!.playlistId;
    const siblings = stations.filter((station) => station.variants.some((variant) => variant.categoryName === folder && variant.playlistId === playlist));
    if (siblings.length > 1) return { kind: 'folder', folder, stations: siblings };
  }
  return { kind: 'all', stations };
}

export function zapList(stations: LiveStation[], current: LiveStation): LiveStation[] {
  return zapScope(stations, current).stations;
}

export function zapNeighbour(list: LiveStation[], currentId: string, step: number): LiveStation | null {
  if (list.length < 2) return null;
  const index = list.findIndex((station) => station.id === currentId);
  if (index < 0) return list[0] ?? null;
  return list[((index + step) % list.length + list.length) % list.length] ?? null;
}
