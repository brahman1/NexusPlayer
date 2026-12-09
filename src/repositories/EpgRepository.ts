import { getDatabase } from '../storage/database';
import type { EpgProgramme } from '../types/domain';
import { stableId } from '../utils/ids';
import { insertRows } from '../storage/preparedStatements';
import type { HttpValidators } from '../services/httpValidators';
import type { ParsedXmltvProgramme } from '../services/xmltvParser';
import { channelDisplayName } from '../services/channelPresentation';
import { indexProgrammeTitles, pruneProgrammeTitles } from './searchIndex';
import { guideKeptWindow } from '../services/guideWindow';

type EpgRow = { id: string; playlist_id: string; channel_tvg_id: string; title: string; description: string | null; starts_at: string; ends_at: string };
export type GuideProgramme = EpgProgramme & { channelId: string; channelName: string; logoUrl: string | null };
function map(row: EpgRow): EpgProgramme {
  return { id: row.id, playlistId: row.playlist_id, channelTvgId: row.channel_tvg_id, title: row.title, description: row.description, startsAt: row.starts_at, endsAt: row.ends_at };
}

export async function replaceEpg(playlistId: string, endpoint: string, programmes: ParsedXmltvProgramme[], validators: HttpValidators) {
  const database = await getDatabase();
  const now = new Date();
  // Only what the screens and replay read: a day ago to a week ahead (`guideWindow.ts`).
  const { from: cutoff, until: ceiling } = guideKeptWindow(now.getTime());
  await database.withExclusiveTransactionAsync(async (database) => {
    await database.runAsync('DELETE FROM epg_programmes WHERE playlist_id = ?', playlistId);
    const kept = programmes.filter((programme) => programme.endsAt >= cutoff && programme.startsAt <= ceiling);
    // One native call per several hundred programmes instead of one each: a guide holds tens of thousands.
    await insertRows(database, 'INSERT INTO epg_programmes (id, playlist_id, channel_tvg_id, title, description, starts_at, ends_at)', kept, (programme) =>
      [stableId('epg', `${playlistId}:${programme.channelTvgId}:${programme.startsAt}`), playlistId, programme.channelTvgId, programme.title, programme.description, programme.startsAt, programme.endsAt]);
    const titles = new Set(kept.map((programme) => programme.title));
    await indexProgrammeTitles(database, titles);
    await pruneProgrammeTitles(database);
    await database.runAsync(`INSERT INTO epg_sources (playlist_id, endpoint, http_etag, http_last_modified, last_synced_at, expires_at, last_error)
      VALUES (?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(playlist_id) DO UPDATE SET endpoint=excluded.endpoint, http_etag=excluded.http_etag,
      http_last_modified=excluded.http_last_modified, last_synced_at=excluded.last_synced_at, expires_at=excluded.expires_at, last_error=NULL`,
    playlistId, endpoint, validators.etag, validators.lastModified, now.toISOString(), new Date(now.getTime() + 6 * 60 * 60 * 1000).toISOString());
  });
}

export class EpgRepository {
  async guideRange(windowStart: Date, windowEnd: Date, limit = 4_000): Promise<GuideProgramme[]> {
    const database = await getDatabase();
    // Channels first, then their programmes through the guide index: the other order compares every
    // programme with every channel (no index on the computed key), and SQLite without statistics may pick it.
    const rows = await database.getAllAsync<GuideProgramme>(
      `SELECT DISTINCT ep.id, ep.playlist_id AS playlistId, ep.channel_tvg_id AS channelTvgId,
              ep.title, ep.description, ep.starts_at AS startsAt, ep.ends_at AS endsAt,
              ch.id AS channelId, ch.name AS channelName, ch.logo_url AS logoUrl
       FROM channels ch CROSS JOIN epg_programmes ep
         ON ch.playlist_id = ep.playlist_id
        AND ep.channel_tvg_id = COALESCE(NULLIF(ch.tvg_id,''),NULLIF(ch.tvg_name,''),ch.name)
       WHERE ep.starts_at < ? AND ep.ends_at > ?
       ORDER BY ch.sort_name COLLATE NOCASE, ep.starts_at
       LIMIT ?`,
      windowEnd.toISOString(), windowStart.toISOString(), Math.min(Math.max(limit, 1), 10_000),
    );
    return rows.map((row) => ({ ...row, channelName: channelDisplayName(row.channelName) }));
  }

  async nowNext(playlistId: string, tvgId: string | null, tvgName: string | null, channelName: string, at = new Date()) {
    const database = await getDatabase();
    const key = tvgId?.trim() || tvgName?.trim() || channelName.trim();
    if (!key) return [];
    if (!tvgId?.trim()) {
      const ambiguity = await database.getFirstAsync<{ count: number }>(`SELECT COUNT(DISTINCT COALESCE(NULLIF(tvg_id,''),id)) AS count FROM channels WHERE playlist_id=? AND (tvg_name=? OR name=?)`, playlistId, key, key);
      if ((ambiguity?.count ?? 0) > 1) return [];
    }
    // A missing explicit guide does not authorize mixing in a differently named guide.
    const rows = await database.getAllAsync<EpgRow>(`SELECT * FROM epg_programmes WHERE playlist_id = ? AND channel_tvg_id = ? AND ends_at > ? ORDER BY starts_at LIMIT 2`, playlistId, key, at.toISOString());
    return rows.map(map);
  }
}
