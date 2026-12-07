import { getDatabase } from '../storage/database';
import type { LiveStation } from '../services/liveCatalog';
import { programmeTitle } from '../services/programmeTitle';

export type LiveProgrammeCard = { id: string; channelId: string; stationId: string; channelName: string; title: string; startsAt: string; endsAt: string; logoUrl: string | null };

export class LiveProgrammeRepository {
  async now(stations: LiveStation[], at = new Date()): Promise<LiveProgrammeCard[]> {
    const candidateStations = stations.slice(0, 200);
    const ids = candidateStations.flatMap((station) => station.variants.slice(0, 2).map((variant) => variant.id));
    if (!ids.length) return [];
    const stationByChannel = new Map(candidateStations.flatMap((station) => station.variants.map((variant) => [variant.id, station] as const)));
    const db = await getDatabase();
    const rows = await db.getAllAsync<Omit<LiveProgrammeCard, 'stationId'>>(`SELECT ep.id, ch.id AS channelId, ch.display_name AS channelName,
      ch.logo_url AS logoUrl, ep.title, ep.starts_at AS startsAt, ep.ends_at AS endsAt
      FROM channels ch JOIN epg_programmes ep ON ep.playlist_id = ch.playlist_id
      AND ep.channel_tvg_id = COALESCE(NULLIF(ch.tvg_id,''),NULLIF(ch.tvg_name,''),ch.name)
      WHERE ch.id IN (${ids.map(() => '?').join(',')}) AND ep.starts_at <= ? AND ep.ends_at > ?
      ORDER BY ep.starts_at DESC`, ...ids, at.toISOString(), at.toISOString());
    const cards = new Map<string, LiveProgrammeCard>();
    for (const row of rows) {
      const station = stationByChannel.get(row.channelId);
      if (station && !cards.has(station.id)) cards.set(station.id, { ...row, title: programmeTitle(row.title), stationId: station.id, channelName: station.name });
    }
    return candidateStations.flatMap((station) => cards.has(station.id) ? [cards.get(station.id)!] : []);
  }
}

export type GuideSlot = { title: string; description: string | null; startsAt: string; endsAt: string };
export type StationGuide = { now: GuideSlot | null; next: GuideSlot | null };

/**
 * What each station shows now and next, from the imported guide, in one query: the programme on air
 * and the one that follows it. Stations without guide data are left out of the map.
 */
export async function guideNowNext(stations: LiveStation[], at = new Date(), limit = 240): Promise<Map<string, StationGuide>> {
  const candidates = stations.slice(0, limit);
  const ids = candidates.flatMap((station) => station.variants.slice(0, 2).map((variant) => variant.id));
  const guide = new Map<string, StationGuide>();
  if (!ids.length) return guide;
  const stationByChannel = new Map(candidates.flatMap((station) => station.variants.map((variant) => [variant.id, station.id] as const)));
  const db = await getDatabase();
  // A programme that started before `at` and one starting within six hours are enough for now and next.
  const horizon = new Date(at.getTime() + 6 * 3_600_000).toISOString();
  const rows = await db.getAllAsync<GuideSlot & { channelId: string }>(`SELECT ch.id AS channelId, ep.title, ep.description,
    ep.starts_at AS startsAt, ep.ends_at AS endsAt
    FROM channels ch JOIN epg_programmes ep ON ep.playlist_id = ch.playlist_id
    AND ep.channel_tvg_id = COALESCE(NULLIF(ch.tvg_id,''),NULLIF(ch.tvg_name,''),ch.name)
    WHERE ch.id IN (${ids.map(() => '?').join(',')}) AND ep.ends_at > ? AND ep.starts_at < ?
    ORDER BY ep.starts_at`, ...ids, at.toISOString(), horizon);
  const moment = at.toISOString();
  for (const { channelId, ...row } of rows) {
    const stationId = stationByChannel.get(channelId);
    if (!stationId) continue;
    const slot = { ...row, title: programmeTitle(row.title) };
    const entry = guide.get(stationId) ?? { now: null, next: null };
    if (slot.startsAt <= moment) { if (!entry.now) entry.now = slot; }
    else if (!entry.next && (!entry.now || slot.startsAt >= entry.now.endsAt)) entry.next = slot;
    guide.set(stationId, entry);
  }
  return guide;
}

const guideKey = (variant: { tvgId: string | null; tvgName: string | null; name: string }) =>
  variant.tvgId?.trim() || variant.tvgName?.trim() || variant.name;

/**
 * The programmes of each station between `from` and `to` (any overlap), in start order. The guide
 * of a station is the one of its first variants that has one.
 */
export async function guideBetween(stations: LiveStation[], from: Date, to: Date, limit = 120): Promise<Map<string, GuideSlot[]>> {
  const candidates = stations.slice(0, limit);
  const ids = candidates.flatMap((station) => station.variants.slice(0, 2).map((variant) => variant.id));
  const schedule = new Map<string, GuideSlot[]>();
  if (!ids.length) return schedule;
  const stationByChannel = new Map(candidates.flatMap((station) => station.variants.map((variant) => [variant.id, station.id] as const)));
  const db = await getDatabase();
  const rows = await db.getAllAsync<GuideSlot & { channelId: string }>(`SELECT ch.id AS channelId, ep.title, ep.description,
    ep.starts_at AS startsAt, ep.ends_at AS endsAt
    FROM channels ch JOIN epg_programmes ep ON ep.playlist_id = ch.playlist_id
    AND ep.channel_tvg_id = COALESCE(NULLIF(ch.tvg_id,''),NULLIF(ch.tvg_name,''),ch.name)
    WHERE ch.id IN (${ids.map(() => '?').join(',')}) AND ep.ends_at > ? AND ep.starts_at < ?
    ORDER BY ep.starts_at`, ...ids, from.toISOString(), to.toISOString());
  const source = new Map<string, string>();
  for (const { channelId, ...slot } of rows) {
    const stationId = stationByChannel.get(channelId);
    if (!stationId) continue;
    // Two variants of a station may carry the same guide: keep the first variant's.
    if ((source.get(stationId) ?? channelId) !== channelId) continue;
    source.set(stationId, channelId);
    const slots = schedule.get(stationId) ?? [];
    slots.push({ ...slot, title: programmeTitle(slot.title) });
    schedule.set(stationId, slots);
  }
  for (const station of candidates) if (!schedule.has(station.id)) schedule.set(station.id, []);
  return schedule;
}

/**
 * Now and next on the stations with a programme on air at `at`, the first `limit` of them in the given
 * order, however far down the list they are: TF1 may rank beyond the 240th station of a big catalog.
 */
export async function guideOnAir(stations: LiveStation[], at = new Date(), limit = 240): Promise<Map<string, StationGuide>> {
  const onAir = await stationsWithGuide(stations, at, new Date(at.getTime() + 1_000));
  return guideNowNext(onAir, at, limit);
}

/** The stations that have guide data between `from` and `to`, in the given order. */
export async function stationsWithGuide(stations: LiveStation[], from: Date, to: Date): Promise<LiveStation[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ playlistId: string; key: string }>(`SELECT DISTINCT playlist_id AS playlistId, channel_tvg_id AS key
    FROM epg_programmes WHERE ends_at > ? AND starts_at < ?`, from.toISOString(), to.toISOString());
  const keys = new Set(rows.map((row) => `${row.playlistId}\u0001${row.key}`));
  if (!keys.size) return [];
  return stations.filter((station) => station.variants.some((variant) => keys.has(`${variant.playlistId}\u0001${guideKey(variant)}`)));
}
