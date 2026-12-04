import { getDatabase, openBatchWriter } from '../storage/database';
import { backgroundTurn } from '../services/foregroundWork';
import { perfMark } from '../services/perfMarkers';
import { translate } from '../i18n';
import type { Playlist } from '../types/domain';
import type { CreatePlaylistInput, PlaylistRepository } from './PlaylistRepository';
import { safeErrorMessage } from '../services/safeError';

type PlaylistRow = {
  id: string;
  name: string;
  source_kind: Playlist['sourceKind'];
  endpoint: string | null;
  created_at: string;
  updated_at: string;
  last_synced_at: string | null;
  channel_count: number;
  sync_status: Playlist['syncStatus'];
  last_error: string | null;
  http_etag: string | null;
  http_last_modified: string | null;
};

function mapPlaylist(row: PlaylistRow): Playlist {
  return {
    id: row.id,
    name: row.name,
    sourceKind: row.source_kind,
    endpoint: row.endpoint,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastSyncedAt: row.last_synced_at,
    channelCount: row.channel_count,
    syncStatus: row.sync_status,
    lastError: row.last_error ? safeErrorMessage(new Error(row.last_error)) : null,
    httpEtag: row.http_etag,
    httpLastModified: row.http_last_modified,
  };
}

export class SQLitePlaylistRepository implements PlaylistRepository {
  async list() {
    const database = await getDatabase();
    const rows = await database.getAllAsync<PlaylistRow>(
      "SELECT * FROM playlists WHERE sync_status <> 'deleting' ORDER BY updated_at DESC",
    );
    return rows.map(mapPlaylist);
  }

  async findById(id: string) {
    const database = await getDatabase();
    const row = await database.getFirstAsync<PlaylistRow>(
      "SELECT * FROM playlists WHERE id = ? AND sync_status <> 'deleting'",
      id,
    );
    return row ? mapPlaylist(row) : null;
  }

  async create(input: CreatePlaylistInput) {
    const database = await getDatabase();
    const now = new Date().toISOString();

    await database.runAsync(
      `INSERT INTO playlists (
        id, name, source_kind, endpoint, created_at, updated_at,
        last_synced_at, channel_count, sync_status, last_error
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, 0, 'idle', NULL)`,
      input.id,
      input.name,
      input.sourceKind,
      input.endpoint,
      now,
      now,
    );

    const playlist = await this.findById(input.id);
    if (!playlist) {
      throw new Error(translate('La playlist créée est introuvable.', 'The created playlist could not be found.'));
    }

    return playlist;
  }

  async rename(id: string, name: string) {
    const database = await getDatabase();
    await database.runAsync(
      'UPDATE playlists SET name = ?, updated_at = ? WHERE id = ?',
      name,
      new Date().toISOString(),
      id,
    );
  }

  /**
   * Hides the source at once and frees its address for a new source; its rows are then deleted in the
   * background, a batch per transaction (a large source takes minutes on a TV, and one transaction
   * held every other write that long: favorites, resume points).
   */
  async remove(id: string) {
    const startedAt = Date.now();
    const database = await getDatabase();
    await database.withExclusiveTransactionAsync(async (database) => {
      // From the few resume points, not from the source's titles (listing 131k titles took 15 s on a TV).
      await database.runAsync("DELETE FROM watch_progress WHERE (media_kind = 'movie' AND EXISTS (SELECT 1 FROM movies m WHERE m.id = watch_progress.media_id AND m.playlist_id = ?)) OR (media_kind = 'episode' AND EXISTS (SELECT 1 FROM episodes e JOIN series s ON s.id = e.series_id WHERE e.id = watch_progress.media_id AND s.playlist_id = ?))", id, id);
      await database.runAsync("UPDATE playlists SET sync_status = 'deleting', source_fingerprint = NULL, endpoint = NULL, updated_at = ? WHERE id = ?", new Date().toISOString(), id);
      // Derived snapshots can still contain deleted titles until next focus.
      await database.runAsync('DELETE FROM catalog_snapshots');
    });
    perfMark('removal-hidden', startedAt);
    void finishSourceRemovals().catch(() => undefined);
  }
}

// Each transaction holds every other write (favorites, resume points): keep it short. Larger batches
// cost far less in total (each one rewrites the same index pages), so the size follows the device.
const REMOVAL_BUDGET_MS = 250;
// What a source owns, in the order it disappears. Catalog sources first: Movies and Series stop showing
// its titles, and deleting a title no longer updates them one by one (7x slower otherwise). Live hides
// the source at once. Deleting the source itself cascades to anything not listed here.
const OWNED_ROWS: [table: string, rows: string][] = [
  ['aggregation_sources', 'SELECT rowid FROM aggregation_sources WHERE playlist_id = ?'],
  ['aggregation_payloads', 'SELECT rowid FROM aggregation_payloads WHERE playlist_id = ?'],
  ['movies', 'SELECT rowid FROM movies WHERE playlist_id = ?'],
  ['episodes', 'SELECT e.rowid FROM episodes e JOIN series s ON s.id = e.series_id WHERE s.playlist_id = ?'],
  ['series', 'SELECT rowid FROM series WHERE playlist_id = ?'],
  ['channels', 'SELECT rowid FROM channels WHERE playlist_id = ?'],
  ['epg_programmes', 'SELECT rowid FROM epg_programmes WHERE playlist_id = ?'],
  ['epg_sources', 'SELECT rowid FROM epg_sources WHERE playlist_id = ?'],
  ['categories', 'SELECT rowid FROM categories WHERE playlist_id = ?'],
];

let removalRequested = false;
let removalJob: Promise<void> | null = null;

/** Deletes the rows of every source being removed, including removals interrupted by the app closing. */
export function finishSourceRemovals(): Promise<void> {
  removalRequested = true;
  removalJob ??= (async () => {
    try {
      while (removalRequested) {
        removalRequested = false;
        const database = await getDatabase();
        const sources = await database.getAllAsync<{ id: string }>("SELECT id FROM playlists WHERE sync_status = 'deleting'");
        if (!sources.length) continue;
        const writer = await openBatchWriter();
        try {
          for (const { id } of sources) await deleteSourceRows(writer, id);
        } finally {
          await writer.close();
        }
      }
    } finally {
      removalJob = null;
    }
  })();
  return removalJob;
}

async function deleteSourceRows(writer: Awaited<ReturnType<typeof openBatchWriter>>, id: string) {
  const startedAt = Date.now();
  const stats = { rows: 0, transactions: 0, longestMs: 0 };
  for (const [table, rows] of OWNED_ROWS) {
    let size = 1000;
    for (;;) {
      await backgroundTurn();
      const batch = size;
      let deleted = 0;
      let started = 0;
      await writer.transaction(async (database) => {
        started = Date.now();
        deleted = (await database.runAsync(`DELETE FROM ${table} WHERE rowid IN (${rows} LIMIT ${batch})`, id)).changes;
      });
      // From the start of the transaction to its commit: a wait behind an import must not shrink the
      // next batch, and the commit writes most of the pages.
      const elapsed = Date.now() - started;
      if (elapsed < REMOVAL_BUDGET_MS / 2) size = Math.min(batch * 2, 64_000);
      else if (elapsed > REMOVAL_BUDGET_MS) size = Math.max(batch >> 1, 500);
      stats.rows += deleted;
      stats.transactions++;
      stats.longestMs = Math.max(stats.longestMs, elapsed);
      if (deleted < batch) break;
    }
    if (table === 'aggregation_sources') perfMark('removal-catalog', startedAt, stats);
  }
  await writer.transaction(async (database) => {
    await database.runAsync("DELETE FROM playlists WHERE id = ? AND sync_status = 'deleting'", id);
    await database.runAsync('DELETE FROM catalog_snapshots');
  });
  perfMark('removal-done', startedAt, stats);
}
