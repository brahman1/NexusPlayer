import { getDatabase } from '../storage/database';
import { SERIES_NEWS_DAYS, type EpisodeNumber } from '../services/seriesNews';
import { shouldKeepProgress } from '../services/watchProgressPolicy';
import type { WatchProgress } from '../types/domain';
import { aggregationRepository,legacyCatalogVisibility } from './AggregationRepository';
import { DiscoveryRepository } from './DiscoveryRepository';

export type ContinueWatchingItem = WatchProgress & {
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  /** Next episode after a finished one: starts at the beginning. */
  upNext?: boolean;
  /** That next episode came with a recent sync, after the last one the series had. */
  newEpisode?: boolean;
};

/** Below this, a title was only sampled: it neither teaches tastes nor counts as watched. */
const HISTORY_MIN_SECONDS = 120;
const HISTORY_LIMIT = 2000;

type ProgressRow = {
  media_id: string;
  media_kind: 'movie' | 'episode';
  position_seconds: number;
  duration_seconds: number;
  updated_at: string;
};

const mapProgress = (row: ProgressRow): WatchProgress => ({
  mediaId: row.media_id,
  mediaKind: row.media_kind,
  positionSeconds: row.position_seconds,
  durationSeconds: row.duration_seconds,
  updatedAt: row.updated_at,
});

export class WatchProgressRepository {
  async get(mediaId: string, mediaKind: 'movie' | 'episode') {
    const database = await getDatabase();
    const row = await database.getFirstAsync<ProgressRow>('SELECT * FROM watch_progress WHERE media_id = ? AND media_kind = ?', mediaId, mediaKind);
    const canonical = await database.getFirstAsync<{ position: number; duration: number; updated_at: string }>(`SELECT u.position,u.duration,u.progress_updated_at AS updated_at FROM canonical_user_state u JOIN aggregation_sources s ON s.canonical_id=u.canonical_id WHERE s.legacy_kind=? AND s.legacy_id=? AND u.position IS NOT NULL AND u.duration>0 LIMIT 1`, mediaKind, mediaId);
    if (canonical && (!row || canonical.updated_at > row.updated_at)) return { mediaId, mediaKind, positionSeconds: canonical.position, durationSeconds: canonical.duration, updatedAt: canonical.updated_at };
    return row ? mapProgress(row) : null;
  }

  async save(mediaId: string, mediaKind: 'movie' | 'episode', positionSeconds: number, durationSeconds: number) {
    if (!Number.isFinite(positionSeconds) || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return;
    if (!shouldKeepProgress(positionSeconds, durationSeconds)) {
      // Past the end credits threshold the title is finished; under 10 s it was barely started.
      if (positionSeconds >= 10) await this.remember(mediaId, mediaKind, positionSeconds, durationSeconds, true);
      await this.clear(mediaId, mediaKind);
      return;
    }
    const database = await getDatabase();
    const persist = async (database: Awaited<ReturnType<typeof getDatabase>>) => {
      if (mediaKind === 'episode') {
        await database.runAsync(
          `DELETE FROM watch_progress
           WHERE media_kind = 'episode' AND media_id <> ? AND media_id IN (
             SELECT sibling.id FROM episodes sibling
             JOIN episodes current ON current.series_id = sibling.series_id
             WHERE current.id = ?
           )`,
          mediaId, mediaId,
        );
      }
      await database.runAsync(
        `INSERT INTO watch_progress (media_id, media_kind, position_seconds, duration_seconds, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(media_id, media_kind) DO UPDATE SET position_seconds = excluded.position_seconds, duration_seconds = excluded.duration_seconds, updated_at = excluded.updated_at`,
        mediaId, mediaKind, positionSeconds, durationSeconds, new Date().toISOString(),
      );
    };
    if (mediaKind === 'episode') await database.withExclusiveTransactionAsync(persist);
    else await persist(database);
    await aggregationRepository.progress(mediaKind, mediaId, positionSeconds, durationSeconds);
    await this.remember(mediaId, mediaKind, positionSeconds, durationSeconds, false);
  }

  /** Playback reached the end: the title is watched and leaves Continue watching. */
  async finish(mediaId: string, mediaKind: 'movie' | 'episode', durationSeconds?: number) {
    await this.remember(mediaId, mediaKind, durationSeconds && durationSeconds > 0 ? durationSeconds : 0, durationSeconds ?? null, true);
    await this.clear(mediaId, mediaKind);
  }

  /** Viewing history, kept after Continue watching forgets a title (see migration V19). */
  private async remember(mediaId: string, mediaKind: 'movie' | 'episode', positionSeconds: number, durationSeconds: number | null, completed: boolean) {
    if (!completed && positionSeconds < HISTORY_MIN_SECONDS) return;
    const database = await getDatabase();
    // A new session (6 h later) counts as another play: replays are a strong taste signal.
    await database.runAsync(
      `INSERT INTO watch_history (media_id, media_kind, watched_at, max_position, duration, completed, plays) VALUES (?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(media_id, media_kind) DO UPDATE SET
         plays = watch_history.plays + CASE WHEN julianday(excluded.watched_at) - julianday(watch_history.watched_at) > 0.25 THEN 1 ELSE 0 END,
         watched_at = excluded.watched_at, max_position = MAX(watch_history.max_position, excluded.max_position),
         duration = COALESCE(excluded.duration, watch_history.duration), completed = MAX(watch_history.completed, excluded.completed)`,
      mediaId, mediaKind, new Date().toISOString(), Math.max(0, positionSeconds), durationSeconds, completed ? 1 : 0,
    );
    if (completed) await database.runAsync(`DELETE FROM watch_history WHERE watched_at < (SELECT watched_at FROM watch_history ORDER BY watched_at DESC LIMIT 1 OFFSET ${HISTORY_LIMIT - 1})`);
  }

  /** Forgets what was watched (suggestions and next episodes), not the current resume points. */
  async clearHistory() {
    const database = await getDatabase();
    await database.runAsync('DELETE FROM watch_history');
  }

  /**
   * Series whose latest watched episode was finished: their next episode, ready to start.
   * Series with an episode in progress are already in Continue watching.
   * A series that got new episodes comes back even if it was finished long ago, first in the row.
   */
  async upNext(exclude: Set<string>, limit = 8): Promise<ContinueWatchingItem[]> {
    const database = await getDatabase();
    const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
    const fresh = new Date(Date.now() - SERIES_NEWS_DAYS * 86_400_000).toISOString();
    const news = new Map((await database.getAllAsync<{ seriesId: string; season: number; episode: number; foundAt: string }>(
      'SELECT series_id AS seriesId, season, episode, found_at AS foundAt FROM series_news WHERE found_at >= ?', fresh)).map((row) => [row.seriesId, row]));
    const finished = await database.getAllAsync<{ episodeId: string; seriesId: string; watchedAt: string; title: string; imageUrl: string | null }>(
      `WITH latest AS (
         SELECT h.media_id, h.watched_at, h.completed, ep.series_id,
                ROW_NUMBER() OVER (PARTITION BY ep.series_id ORDER BY h.watched_at DESC) AS series_rank
         FROM watch_history h JOIN episodes ep ON h.media_kind = 'episode' AND ep.id = h.media_id
         WHERE h.watched_at >= ? OR ep.series_id IN (SELECT series_id FROM series_news WHERE found_at >= ?)
       )
       SELECT latest.media_id AS episodeId, latest.series_id AS seriesId, latest.watched_at AS watchedAt,
              COALESCE(NULLIF(s.display_name, ''), s.name) AS title, s.poster_url AS imageUrl
       FROM latest JOIN series s ON s.id = latest.series_id
       WHERE latest.series_rank = 1 AND latest.completed = 1 AND ${legacyCatalogVisibility('s', 'series')}
       ORDER BY latest.series_id IN (SELECT series_id FROM series_news WHERE found_at >= ?) DESC, latest.watched_at DESC LIMIT ?`,
      since, fresh, fresh, limit * 2,
    );
    const items: ContinueWatchingItem[] = [];
    for (const row of finished) {
      if (exclude.has(row.seriesId) || items.length >= limit) continue;
      const next = await new DiscoveryRepository().nextEpisode(row.episodeId);
      if (!next) continue;
      const found = news.get(row.seriesId);
      const number = found ? await database.getFirstAsync<EpisodeNumber>('SELECT season_number AS season, episode_number AS episode FROM episodes WHERE id = ?', next.id) : null;
      const isNew = Boolean(found && number && (number.season > found.season || (number.season === found.season && number.episode >= found.episode)));
      items.push({ mediaId: next.id, mediaKind: 'episode', positionSeconds: 0, durationSeconds: 0, updatedAt: isNew && found!.foundAt > row.watchedAt ? found!.foundAt : row.watchedAt, title: row.title, subtitle: next.name, imageUrl: row.imageUrl, upNext: true, ...isNew ? { newEpisode: true } : {} });
    }
    return items;
  }

  async clear(mediaId: string, mediaKind: 'movie' | 'episode') {
    const database = await getDatabase();
    await database.runAsync('DELETE FROM watch_progress WHERE media_id = ? AND media_kind = ?', mediaId, mediaKind);
    await aggregationRepository.progress(mediaKind, mediaId, null, null);
  }

  /** Titles in progress, then the next episode of series whose last episode was finished, newest first. */
  async continueWatching(limit = 16): Promise<ContinueWatchingItem[]> {
    const current = await this.inProgress(limit);
    const episodes = current.filter(item => item.mediaKind === 'episode').map(item => item.mediaId);
    const database = await getDatabase();
    const series = episodes.length ? await database.getAllAsync<{ series_id: string }>(`SELECT series_id FROM episodes WHERE id IN(${episodes.map(() => '?').join(',')})`, ...episodes) : [];
    const next = await this.upNext(new Set(series.map(row => row.series_id)));
    return [...current, ...next].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit);
  }

  private async inProgress(limit: number): Promise<ContinueWatchingItem[]> {
    if (await aggregationRepository.ready()) return aggregationRepository.continuing(limit);
    const database = await getDatabase();
    return database.getAllAsync<ContinueWatchingItem>(
      `WITH latest_series_progress AS (
         SELECT wp.media_id, wp.media_kind, wp.position_seconds, wp.duration_seconds, wp.updated_at,
                COALESCE(NULLIF(ep.display_name, ''), ep.name) AS episode_name, ep.season_number, ep.episode_number, ep.series_id,
                ROW_NUMBER() OVER (PARTITION BY ep.series_id ORDER BY wp.updated_at DESC) AS series_rank
         FROM watch_progress wp
         JOIN episodes ep ON wp.media_kind = 'episode' AND ep.id = wp.media_id
       )
       SELECT wp.media_id AS mediaId, wp.media_kind AS mediaKind, wp.position_seconds AS positionSeconds,
              wp.duration_seconds AS durationSeconds, wp.updated_at AS updatedAt,
              COALESCE(NULLIF(m.display_name, ''), m.name) AS title, NULL AS subtitle, m.poster_url AS imageUrl
       FROM watch_progress wp JOIN movies m ON wp.media_kind = 'movie' AND m.id = wp.media_id
       WHERE ${legacyCatalogVisibility('m','movie')}
       UNION ALL
       SELECT latest.media_id AS mediaId, latest.media_kind AS mediaKind, latest.position_seconds AS positionSeconds,
              latest.duration_seconds AS durationSeconds, latest.updated_at AS updatedAt,
              COALESCE(NULLIF(s.display_name, ''), s.name) AS title, 'S' || latest.season_number || ' E' || latest.episode_number || ' · ' || latest.episode_name AS subtitle,
              s.poster_url AS imageUrl
       FROM latest_series_progress latest JOIN series s ON s.id = latest.series_id
       WHERE latest.series_rank = 1 AND ${legacyCatalogVisibility('s','series')}
       ORDER BY updatedAt DESC LIMIT ?`,
      limit,
    );
  }

  async resumeEpisodeForSeries(seriesId: string) {
    if (await aggregationRepository.ready()) return aggregationRepository.resumeSeries(seriesId);
    const database = await getDatabase();
    return database.getFirstAsync<{ id: string; position_seconds: number }>(
      `SELECT ep.id, wp.position_seconds FROM watch_progress wp
       JOIN episodes ep ON ep.id = wp.media_id AND wp.media_kind = 'episode'
       WHERE ep.series_id = ? ORDER BY wp.updated_at DESC LIMIT 1`,
      seriesId,
    );
  }
}
