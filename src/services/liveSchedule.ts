import type { GuideSlot } from '../repositories/LiveProgrammeRepository';
import type { LiveStation } from './liveCatalog';
import { numberChannels } from './tntNumbers';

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
 * watching one of them, otherwise the provider folder of the stream playing, in the provider's own
 * order (as in the source's list: TF1 before TFX), otherwise the whole list. It wraps around at both
 * ends. The player keeps the list of the channel zapping started from: see `PlayerScreen`.
 */
export type ZapScope = {
  kind: 'favorites' | 'folder' | 'all'; folder?: string; stations: LiveStation[];
  /** Each channel's number, in the order of `stations`: TNT numbers for French channels (`tnt`), else its place. */
  numbers: number[]; tnt: boolean;
};
const scoped = (kind: ZapScope['kind'], list: LiveStation[], folder?: string): ZapScope => ({ kind, ...(folder ? { folder } : {}), ...numberChannels(list) });

export function zapScope(stations: LiveStation[], current: LiveStation, playingId?: string): ZapScope {
  if (current.isFavorite) {
    const favorites = stations.filter((station) => station.isFavorite);
    if (favorites.length > 1) return scoped('favorites', favorites);
  }
  // A channel grouped from several folders zaps through the folder of the stream playing.
  const playing = current.variants.find((variant) => variant.id === playingId) ?? current.variants[0];
  const folder = playing?.categoryName;
  if (playing && folder) {
    const siblings = stations.flatMap((station, index) => {
      let order = Number.MAX_SAFE_INTEGER;
      let found = false;
      for (const variant of station.variants) {
        if (variant.categoryName !== folder || variant.playlistId !== playing.playlistId) continue;
        found = true;
        if (variant.providerOrder && variant.providerOrder < order) order = variant.providerOrder;
      }
      return found ? [{ station, order, index }] : [];
    });
    // The provider's order where it is known; channels without one keep the catalog's order, after.
    siblings.sort((a, b) => a.order - b.order || a.index - b.index);
    if (siblings.length > 1) return scoped('folder', siblings.map((entry) => entry.station), folder);
  }
  return scoped('all', stations);
}

/** The channel a run of zapping started from, and the stream it was playing. */
export type ZapOrigin = { station: string; channel: string };

/**
 * The list a run of zapping goes through: the one it started from, as long as the channel watched is
 * in it (TFX stays after TF1, wherever else TFX is filed); else the list of the channel watched, which
 * starts a new run (a related channel, one found by search).
 */
export function keptZapScope(stations: LiveStation[], origin: ZapOrigin | null, current: LiveStation, playingId: string): { scope: ZapScope; origin: ZapOrigin } {
  const start = origin ? stations.find((station) => station.id === origin.station) : undefined;
  const kept = origin && start ? zapScope(stations, start, origin.channel) : null;
  if (origin && kept?.stations.some((station) => station.id === current.id)) return { scope: kept, origin };
  return { scope: zapScope(stations, current, playingId), origin: { station: current.id, channel: playingId } };
}

export function zapList(stations: LiveStation[], current: LiveStation, playingId?: string): LiveStation[] {
  return zapScope(stations, current, playingId).stations;
}

export function zapNeighbour(list: LiveStation[], currentId: string, step: number): LiveStation | null {
  if (list.length < 2) return null;
  const index = list.findIndex((station) => station.id === currentId);
  if (index < 0) return list[0] ?? null;
  return list[((index + step) % list.length + list.length) % list.length] ?? null;
}
