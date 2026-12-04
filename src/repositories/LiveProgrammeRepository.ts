import { getDatabase } from '../storage/database';
import type { LiveStation } from '../services/liveCatalog';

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
      if (station && !cards.has(station.id)) cards.set(station.id, { ...row, stationId: station.id, channelName: station.name });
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
  for (const { channelId, ...slot } of rows) {
    const stationId = stationByChannel.get(channelId);
    if (!stationId) continue;
    const entry = guide.get(stationId) ?? { now: null, next: null };
    if (slot.startsAt <= moment) { if (!entry.now) entry.now = slot; }
    else if (!entry.next && (!entry.now || slot.startsAt >= entry.now.endsAt)) entry.next = slot;
    guide.set(stationId, entry);
  }
  return guide;
}
