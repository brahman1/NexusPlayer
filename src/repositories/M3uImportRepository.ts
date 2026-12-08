import type { M3uReaderLike } from 'nexus-core';
import { getDatabase } from '../storage/database';
import { translate } from '../i18n';
import type { SourceKind } from '../types/domain';
import { stableId } from '../utils/ids';
import type { ParsedM3uChannel } from '../services/m3uParser';
import type { HttpValidators } from '../services/httpValidators';
import { categoryDisplayName, categorySortKey, channelDisplayName, inferChannelMetadata, naturalSortKey } from '../services/channelPresentation';
import { aggregationRepository, providerPayloadConflict, providerPayloadHead, serializeProviderPayload } from './AggregationRepository';
import { insertRows } from '../storage/preparedStatements';
import { invalidateCatalogData } from '../services/catalogInvalidation';
import {
  createPlaylistSyncReport,
  type ExistingChannelSnapshot,
  type PlaylistSyncReport,
} from '../services/playlistSync';

export type StoreM3uImportInput = {
  playlistId: string;
  name: string;
  sourceKind: Extract<SourceKind, 'm3u-url' | 'm3u-file'>;
  endpoint: string;
  sourceFingerprint: string;
  channels: ParsedM3uChannel[];
  httpValidators?: HttpValidators;
};

type ExistingChannelRow = {
  name: string;
  stream_url: string;
  group_title: string | null;
  tvg_id: string | null;
  tvg_name: string | null;
  logo_url: string | null;
  language: string | null;
  country: string | null;
  is_favorite: number;
  last_watched_at: string | null;
};

export class DuplicatePlaylistError extends Error {
  constructor(public readonly existingPlaylistId: string, existingName: string) {
    super(translate(`Cette source existe déjà dans « ${existingName} ».`, `This source already exists in "${existingName}".`));
    this.name = 'DuplicatePlaylistError';
  }
}

async function findDuplicate(sourceFingerprint: string, sourceKind: SourceKind, endpoint: string) {
  const database = await getDatabase();
  return database.getFirstAsync<{ id: string; name: string; source_fingerprint: string | null }>(
    `SELECT id, name, source_fingerprint FROM playlists
     WHERE source_fingerprint = ? OR (source_kind = ? AND endpoint = ?)
     ORDER BY updated_at DESC LIMIT 1`,
    sourceFingerprint,
    sourceKind,
    endpoint,
  );
}

async function insertChannels(
  playlistId: string,
  channels: ParsedM3uChannel[],
  preserved = new Map<string, ExistingChannelSnapshot>(),
  database?: Awaited<ReturnType<typeof getDatabase>>,
) {
  database ??= await getDatabase();
  // Three multi-row writes instead of two or three native calls per channel.
  const categoryIds = new Map<string, string>();
  const categories: (string | number)[][] = [];
  // The playlist's own order: its line in the file.
  const rows = channels.map((channel, index) => {
    let categoryId = categoryIds.get(channel.groupTitle);
    if (!categoryId) {
      categoryId = stableId('category', `${playlistId}:${channel.groupTitle}`);
      categoryIds.set(channel.groupTitle, categoryId);
      categories.push([categoryId, playlistId, channel.groupTitle, categoryDisplayName(channel.groupTitle, 'live'),
        categorySortKey(channel.groupTitle, 'live'), categoryIds.size - 1]);
    }
    const previous = preserved.get(channel.streamUrl);
    const displayName = channelDisplayName(channel.name);
    const metadata = inferChannelMetadata(channel.name, channel.groupTitle, channel.language, channel.country);
    const id = stableId('channel', `${playlistId}:${channel.entryKey ?? channel.streamUrl}`);
    return {
      id, channel,
      row: [id, playlistId, categoryId, channel.name, displayName, naturalSortKey(displayName), channel.streamUrl, channel.tvgId,
        channel.tvgName, channel.logoUrl, metadata.language, metadata.country, previous?.isFavorite ? 1 : 0,
        previous?.lastWatchedAt ?? null, index + 1],
    };
  });
  await insertRows(database, `INSERT INTO categories (id, playlist_id, name, display_name, sort_name, kind, position)`, categories,
    (row) => [...row.slice(0, 5), 'live', row[5]!]);
  await insertRows(database, `INSERT INTO channels (
      id, playlist_id, category_id, name, display_name, sort_name, stream_url, tvg_id, tvg_name,
      logo_url, language, country, is_favorite, last_watched_at, provider_order
    )`, rows, (item) => item.row);
  await insertRows(database, providerPayloadHead, rows, ({ id, channel }) =>
    [playlistId, 'channel', id, serializeProviderPayload({ ...channel.attributes, rawLine: channel.rawLine, original: channel })],
  providerPayloadConflict);
}

function mapExisting(row: ExistingChannelRow): ExistingChannelSnapshot {
  return {
    name: row.name,
    streamUrl: row.stream_url,
    groupTitle: row.group_title || 'Sans catégorie',
    tvgId: row.tvg_id,
    tvgName: row.tvg_name,
    logoUrl: row.logo_url,
    language: row.language,
    country: row.country,
    isFavorite: row.is_favorite === 1,
    lastWatchedAt: row.last_watched_at,
  };
}

/** The source row of an M3U playlist, with its channel count. */
export type M3uSourceRow = Omit<StoreM3uImportInput, 'channels'> & { channelCount: number };

export async function storeM3uImport(input: StoreM3uImportInput) {
  const { channels, ...source } = input;
  await storeM3uSource({ ...source, channelCount: channels.length }, (database) => insertChannels(input.playlistId, channels, undefined, database));
}

/** Android: the channels the Rust core read as it downloaded, written by the core after the source row. */
export async function storeM3uImportFromCore(input: M3uSourceRow, playlist: M3uReaderLike) {
  await storeM3uSource(input, async (database) => {
    if (!database.storeM3u) throw new Error('The Rust core does not hold this database.');
    await database.storeM3u(playlist);
  });
}

async function storeM3uSource(input: M3uSourceRow, writeChannels: (database: Awaited<ReturnType<typeof getDatabase>>) => Promise<void>) {
  const duplicate = await findDuplicate(input.sourceFingerprint, input.sourceKind, input.endpoint);
  if (duplicate) {
    if (!duplicate.source_fingerprint) {
      const database = await getDatabase();
      await database.runAsync(
        'UPDATE OR IGNORE playlists SET source_fingerprint = ? WHERE id = ?',
        input.sourceFingerprint,
        duplicate.id,
      );
    }
    throw new DuplicatePlaylistError(duplicate.id, duplicate.name);
  }

  const database = await getDatabase();
  const now = new Date().toISOString();
  await database.withExclusiveTransactionAsync(async (database) => {
    await database.runAsync(
      `INSERT INTO playlists (
        id, name, source_kind, endpoint, source_fingerprint, created_at, updated_at,
        last_synced_at, channel_count, sync_status, last_error, http_etag, http_last_modified
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', NULL, ?, ?)`,
      input.playlistId,
      input.name,
      input.sourceKind,
      input.endpoint,
      input.sourceFingerprint,
      now,
      now,
      now,
      input.channelCount,
      input.httpValidators?.etag ?? null,
      input.httpValidators?.lastModified ?? null,
    );
    await writeChannels(database);
  });
  invalidateCatalogData();
}

export async function setPlaylistSyncing(playlistId: string) {
  const database = await getDatabase();
  await database.runAsync(
    `UPDATE playlists SET sync_status = 'syncing', last_error = NULL WHERE id = ?`,
    playlistId,
  );
}

export async function markPlaylistSyncFailed(playlistId: string, message: string) {
  const database = await getDatabase();
  await database.runAsync(
    `UPDATE playlists SET sync_status = 'error', last_error = ?, updated_at = ? WHERE id = ?`,
    message,
    new Date().toISOString(),
    playlistId,
  );
}

export async function replaceM3uContent(
  playlistId: string,
  channels: ParsedM3uChannel[],
  httpValidators?: HttpValidators,
): Promise<PlaylistSyncReport> {
  await aggregationRepository.ensure();
  const database = await getDatabase();
  const rows = await database.getAllAsync<ExistingChannelRow>(
    `SELECT ch.name, ch.stream_url, c.name AS group_title, ch.tvg_id, ch.tvg_name,
            ch.logo_url, ch.language, ch.country, ch.is_favorite, ch.last_watched_at
     FROM channels ch LEFT JOIN categories c ON c.id = ch.category_id
     WHERE ch.playlist_id = ?`,
    playlistId,
  );
  const existing = rows.map(mapExisting);
  const report = createPlaylistSyncReport(existing, channels);
  const preserved = new Map(existing.map((channel) => [channel.streamUrl, channel]));
  const now = new Date().toISOString();

  await database.withExclusiveTransactionAsync(async (database) => {
    await database.runAsync('DELETE FROM channels WHERE playlist_id = ?', playlistId);
    await database.runAsync('DELETE FROM categories WHERE playlist_id = ?', playlistId);
    await insertChannels(playlistId, channels, preserved, database);
    await markReplaced(database, playlistId, channels.length, now, httpValidators);
  });

  invalidateCatalogData();
  return report;
}

/**
 * Android: a refresh from the playlist the Rust core read. The core compares it with the stored channels,
 * then replaces them, each keeping its favorite mark and last viewing by address.
 */
export async function replaceM3uContentFromCore(playlistId: string, playlist: M3uReaderLike, channelCount: number, httpValidators?: HttpValidators): Promise<PlaylistSyncReport> {
  await aggregationRepository.ensure();
  const database = await getDatabase();
  const now = new Date().toISOString();
  let report: PlaylistSyncReport | undefined;
  await database.withExclusiveTransactionAsync(async (database) => {
    if (!database.replaceM3u) throw new Error('The Rust core does not hold this database.');
    report = await database.replaceM3u(playlist);
    await markReplaced(database, playlistId, channelCount, now, httpValidators);
  });
  invalidateCatalogData();
  return report!;
}

async function markReplaced(database: Awaited<ReturnType<typeof getDatabase>>, playlistId: string, channelCount: number, now: string, httpValidators?: HttpValidators) {
  await database.runAsync(
    `UPDATE playlists SET channel_count = ?, sync_status = 'ready', last_error = NULL,
     last_synced_at = ?, updated_at = ?, http_etag = ?, http_last_modified = ? WHERE id = ?`,
    channelCount,
    now,
    now,
    httpValidators?.etag ?? null,
    httpValidators?.lastModified ?? null,
    playlistId,
  );
}

export async function markPlaylistUnchanged(
  playlistId: string,
  httpValidators: HttpValidators,
) {
  const database = await getDatabase();
  const now = new Date().toISOString();
  await database.runAsync(
    `UPDATE playlists SET sync_status = 'ready', last_error = NULL, last_synced_at = ?,
     updated_at = ?, http_etag = ?, http_last_modified = ? WHERE id = ?`,
    now,
    now,
    httpValidators.etag,
    httpValidators.lastModified,
    playlistId,
  );
}
