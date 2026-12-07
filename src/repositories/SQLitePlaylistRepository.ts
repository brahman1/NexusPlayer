import { getDatabase } from '../storage/database';
import { homeSnapshot } from '../storage/homeSnapshot';
import { liveCatalogSnapshot } from '../storage/liveCatalogSnapshot';
import { perfMark } from '../services/perfMarkers';
import { finishSourceRemovals } from './sourceRemoval';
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
    homeSnapshot.clear();
    void liveCatalogSnapshot.forget();
    perfMark('removal-hidden', startedAt);
    void finishSourceRemovals().catch(() => undefined);
  }
}
