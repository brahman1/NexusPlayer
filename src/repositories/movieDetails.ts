import { getDatabase } from '../storage/database';
import type { XtreamVodInfo } from '../services/xtreamClient';
import { aggregationRepository, legacyCatalogVisibility } from './AggregationRepository';
import { ensureCatalogIndexes } from '../storage/catalogIndexes';

/** Details read from a movie's own page at the provider; `info` null: the page had none. */
export type MovieDetails = { movieId: string; info: XtreamVodInfo | null };
type Listener = (saved: MovieDetails[]) => void;

/**
 * The catalog revisions move on once for many movies, every ten minutes at most: each move rebuilds
 * the catalog rows on the next visit, and moving the aggregation's revision started a whole pass over
 * every title for one movie.
 */
const PUBLISH_EVERY_MS = 10 * 60_000;
/** Even with nothing left to read: titles looked at one by one would rebuild the rows each time. */
export const PUBLISH_FORCED_EVERY_MS = 2 * 60_000;
const listeners = new Set<Listener>();
let publishedAt = 0;

export const movieDetails = {
  /**
   * Saves details read since the last call, in one transaction. A movie is written once (`genre` NULL
   * means "never read"; an empty genre, "read, the provider has none"). The revisions stay as they are
   * meanwhile (`vod_enrichment` for the movie rows, `aggregation_bulk` for the genres of their catalog
   * identities): both flags are set inside the transaction only, so a rollback clears them too.
   */
  async save(entries: MovieDetails[]) {
    if (!entries.length) return [];
    const saved: MovieDetails[] = [];
    const database = await getDatabase();
    await database.withExclusiveTransactionAsync(async (connection) => {
      await connection.runAsync('UPDATE vod_enrichment SET active = 1 WHERE id = 1');
      await connection.runAsync('UPDATE aggregation_bulk SET active = 1 WHERE id = 1');
      for (const entry of entries) {
        const { info } = entry;
        const result = await connection.runAsync(`UPDATE movies SET genre = ?, plot = COALESCE(NULLIF(plot, ''), ?), rating = COALESCE(rating, ?),
          backdrop_url = COALESCE(backdrop_url, ?), release_year = COALESCE(release_year, ?), cast_names = COALESCE(cast_names, ?), director = COALESCE(director, ?),
          duration_seconds = COALESCE(duration_seconds, ?) WHERE id = ? AND genre IS NULL`,
        info?.genre ?? '', info?.plot ?? null, info?.rating ?? null, info?.backdropUrl ?? null, info?.year ?? null, info?.cast ?? null, info?.director ?? null,
        info?.durationSeconds ?? null, entry.movieId);
        if (!result.changes) continue;
        saved.push(entry);
        if (info?.genre) await aggregationRepository.applyProviderGenre('movie', entry.movieId, info.genre, connection);
      }
      await connection.runAsync('UPDATE aggregation_bulk SET active = 0 WHERE id = 1');
      // Still to show in the rows: counted with the details, so a closed app does not forget them.
      await connection.runAsync('UPDATE vod_enrichment SET active = 0, pending = pending + ? WHERE id = 1', saved.length);
    });
    if (saved.length) for (const listener of listeners) listener(saved);
    return saved;
  },
  /**
   * Moves the catalog revisions on so the rows show the details saved since, every ten minutes at most
   * while details keep coming (`force`: when there is nothing left to read, every two minutes at most).
   * Details saved before the app was last closed count too.
   */
  async publish(force = false) {
    if (Date.now() - publishedAt < (force ? PUBLISH_FORCED_EVERY_MS : PUBLISH_EVERY_MS)) return false;
    const database = await getDatabase();
    let published = false;
    await database.withExclusiveTransactionAsync(async (connection) => {
      const row = await connection.getFirstAsync<{ pending: number }>('SELECT pending FROM vod_enrichment WHERE id = 1');
      if (!row?.pending) return;
      await connection.execAsync('UPDATE vod_catalog_revision SET value = value + 1 WHERE id = 1; UPDATE aggregation_presentation_clock SET value = value + 1 WHERE id = 1; UPDATE vod_enrichment SET pending = 0 WHERE id = 1;');
      published = true;
    });
    if (published) publishedAt = Date.now();
    return published;
  },
  /** How many movies saved are not shown in the rows yet. */
  async unshown() {
    const row = await (await getDatabase()).getFirstAsync<{ pending: number }>('SELECT pending FROM vod_enrichment WHERE id = 1');
    return row?.pending ?? 0;
  },
  /** Movies never read, newest first, of sources still installed and titles the parental setting shows. */
  async pending(limit: number, skip: readonly string[] = []) {
    const database = await getDatabase();
    await ensureCatalogIndexes();
    const skipped = skip.slice(-500);
    const rows = await database.getAllAsync<{ id: string }>(`SELECT m.id FROM movies m JOIN playlists p ON p.id = m.playlist_id
      WHERE m.genre IS NULL AND m.stream_url LIKE 'xtream://movie/%' AND p.sync_status IS NOT 'deleting' AND ${legacyCatalogVisibility('m', 'movie')}
      ${skipped.length ? `AND m.id NOT IN (${skipped.map(() => '?').join(', ')})` : ''}
      ORDER BY m.added_at DESC, m.id LIMIT ?`, ...skipped, limit);
    return rows.map((row) => row.id);
  },
  subscribe(listener: Listener) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
