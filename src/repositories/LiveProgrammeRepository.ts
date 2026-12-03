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
