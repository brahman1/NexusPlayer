import { getDatabase } from '../storage/database';
import { archiveDays } from '../services/catchup';

/**
 * Of these channels (a station's versions), the one whose provider keeps the most days of replay,
 * read from the provider entry kept at import (`tv_archive`, `tv_archive_duration`). Null without replay.
 */
export async function replayChannel(channelIds: readonly string[]): Promise<{ channelId: string; days: number } | null> {
  if (!channelIds.length) return null;
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ id: string; archive: unknown; duration: unknown }>(
    `SELECT legacy_id AS id, json_extract(payload,'$.tv_archive') AS archive, json_extract(payload,'$.tv_archive_duration') AS duration
     FROM aggregation_payloads WHERE kind='channel' AND legacy_id IN(${channelIds.map(() => '?').join(',')})`, ...channelIds);
  let best: { channelId: string; days: number } | null = null;
  for (const row of rows) {
    const days = archiveDays({ tv_archive: row.archive, tv_archive_duration: row.duration });
    if (days > (best?.days ?? 0)) best = { channelId: row.id, days };
  }
  return best;
}
