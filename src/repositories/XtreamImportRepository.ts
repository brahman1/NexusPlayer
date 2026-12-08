import type { XtreamSectionReaderLike } from 'nexus-core';
import { getDatabase } from '../storage/database';
import { providerPayloadConflict, providerPayloadHead, serializeProviderPayload } from './AggregationRepository';
import { insertRows } from '../storage/preparedStatements';
import { translate } from '../i18n';
import { xtreamId } from '../utils/ids';
import { deduplicateXtreamCatalog, type XtreamCatalog, type XtreamSection, type XtreamSectionCatalog, xtreamArtwork, xtreamProviderOrder, xtreamRating, xtreamTimestamp } from '../services/xtreamClient';
import { categoryDisplayName, categorySortKey, channelDisplayName, inferChannelMetadata, mediaDisplayName, naturalSortKey } from '../services/channelPresentation';
import { listDigest } from './XtreamSyncRepository';

type DB=Awaited<ReturnType<typeof getDatabase>>;
type SourceStatus = 'ready' | 'syncing';
const emptySections = { liveCategories: [], liveStreams: [], vodCategories: [], vodStreams: [], seriesCategories: [], series: [] };

/** Creates the source row; refuses a source already installed under another name. */
async function persistSource(database: DB, playlistId: string, name: string, endpoint: string, sourceFingerprint: string, channelCount: number, status: SourceStatus) {
  const duplicate = await database.getFirstAsync<{ name: string }>('SELECT name FROM playlists WHERE source_fingerprint = ?', sourceFingerprint);
  if (duplicate) throw new Error(translate(`Cette source existe déjà dans « ${duplicate.name} ».`, `This source already exists in "${duplicate.name}".`));
  const now = new Date().toISOString();
  await database.runAsync(`INSERT INTO playlists (id, name, source_kind, endpoint, source_fingerprint, created_at, updated_at, last_synced_at, channel_count, sync_status) VALUES (?, ?, 'xtream', ?, ?, ?, ?, ?, ?, ?)`, playlistId, name, endpoint, sourceFingerprint, now, now, now, channelCount, status);
}

/** Writes one section (categories, provider payloads, then entities) with one native call per chunk. */
async function persistSection<S extends XtreamSection>(database: DB, playlistId: string, section: S, data: XtreamSectionCatalog<S>) {
  const kind = section === 'live' ? 'live' : section === 'vod' ? 'movie' : 'series';
  const clean = deduplicateXtreamCatalog({ ...emptySections,
    ...(section === 'live' ? { liveCategories: data.categories, liveStreams: data.items } : section === 'vod' ? { vodCategories: data.categories, vodStreams: data.items } : { seriesCategories: data.categories, series: data.items }) } as XtreamCatalog);
  const categories = section === 'live' ? clean.liveCategories : section === 'vod' ? clean.vodCategories : clean.seriesCategories;
  const categoryIds = new Map<string, string>();
  const categoryNames = new Map<string, string>();
  await insertRows(database, 'INSERT INTO categories (id, playlist_id, name, display_name, sort_name, kind, position)', categories.map((item, index) => {
    const id = xtreamId('category', `${playlistId}:${kind}:${item.category_id}`);
    const rawName = item.category_name || 'Sans catégorie';
    categoryIds.set(String(item.category_id), id); categoryNames.set(String(item.category_id), rawName);
    return [id, playlistId, rawName, categoryDisplayName(rawName, kind), categorySortKey(rawName, kind), kind, index];
  }), row => row);
  const payloadKind = kind === 'live' ? 'channel' : kind;
  const items = section === 'live' ? clean.liveStreams : section === 'vod' ? clean.vodStreams : clean.series;
  await insertRows<(typeof items)[number]>(database, providerPayloadHead, items, item => {
    const provider = 'series_id' in item ? item.series_id : item.stream_id;
    const id = xtreamId(payloadKind, payloadKind === 'channel' ? `${playlistId}:live:${provider}` : `${playlistId}:${provider}`);
    return [playlistId, payloadKind, id, serializeProviderPayload((item as unknown as { rawPayload?: unknown }).rawPayload ?? item)];
  }, providerPayloadConflict);
  if (section === 'live') await insertRows(database, 'INSERT INTO channels (id, playlist_id, category_id, name, display_name, sort_name, stream_url, tvg_id, tvg_name, logo_url, language, country, provider_order)', clean.liveStreams.map((item, index) => ({ ...item, order: xtreamProviderOrder(item, index) })), item => {
    const displayName = channelDisplayName(item.name);
    const metadata = inferChannelMetadata(item.name, categoryNames.get(String(item.category_id)) ?? '');
    return [xtreamId('channel', `${playlistId}:live:${item.stream_id}`), playlistId, categoryIds.get(String(item.category_id)) ?? null, item.name, displayName, naturalSortKey(displayName), `xtream://live/${item.stream_id}.${item.container_extension || 'ts'}`, item.epg_channel_id || null, item.name, item.stream_icon || null, metadata.language, metadata.country, item.order];
  });
  // With the list's digest, as a refresh writes it: the first refresh then leaves unchanged movies alone.
  if (section === 'vod') await insertRows(database, 'INSERT INTO movies (id, playlist_id, category_id, name, display_name, sort_name, stream_url, poster_url, plot, release_year, external_id, genre, rating, backdrop_url, added_at, list_signature)', clean.vodStreams, item => {
    const displayName = mediaDisplayName(item.name);
    const row = [xtreamId('movie', `${playlistId}:${item.stream_id}`), playlistId, categoryIds.get(String(item.category_id)) ?? null, item.name, displayName, naturalSortKey(displayName), `xtream://movie/${item.stream_id}.${item.container_extension || 'mp4'}`, item.stream_icon || null, item.plot || null, Number.parseInt(item.releaseDate?.slice(0, 4) || '', 10) || null, String(item.stream_id), item.genre?.trim() || null, xtreamRating(item.rating), xtreamArtwork(item.backdrop_path), xtreamTimestamp(item.added)] as const;
    return [...row, listDigest(row[2], row[3], row[6], row[7], row[8], row[9], row[10], row[11], row[12], row[13], row[14])];
  });
  if (section === 'series') await insertRows(database, 'INSERT INTO series (id, playlist_id, category_id, name, display_name, sort_name, poster_url, plot, external_id, genre, rating, backdrop_url, release_year, added_at)', clean.series, item => {
    const displayName = mediaDisplayName(item.name);
    return [xtreamId('series', `${playlistId}:${item.series_id}`), playlistId, categoryIds.get(String(item.category_id)) ?? null, item.name, displayName, naturalSortKey(displayName), item.cover || null, item.plot || null, String(item.series_id), item.genre?.trim() || null, xtreamRating(item.rating), xtreamArtwork(item.backdrop_path), Number.parseInt(item.releaseDate?.slice(0, 4) || '', 10) || null, xtreamTimestamp(item.last_modified)];
  });
  return items.length;
}

async function inExclusiveTransaction<T>(task: (database: DB) => Promise<T>): Promise<T> {
  const database = await getDatabase();
  let result: T | undefined;
  if (database.withExclusiveTransactionAsync) await database.withExclusiveTransactionAsync(async transaction => { result = await task(transaction as DB); });
  else await database.withTransactionAsync(async () => { result = await task(database); });
  return result as T;
}

/** Whole catalog in one transaction (all or nothing). */
export async function persistCatalog(database:DB,playlistId: string, name: string, endpoint: string, sourceFingerprint: string, catalog: XtreamCatalog) {
  await persistSource(database, playlistId, name, endpoint, sourceFingerprint, deduplicateXtreamCatalog(catalog).liveStreams.length, 'ready');
  const channels = await persistSection(database, playlistId, 'live', { categories: catalog.liveCategories, items: catalog.liveStreams });
  const movies = await persistSection(database, playlistId, 'vod', { categories: catalog.vodCategories, items: catalog.vodStreams });
  const series = await persistSection(database, playlistId, 'series', { categories: catalog.seriesCategories, items: catalog.series });
  return { channels, movies, series };
}
export async function storeXtreamCatalog(playlistId:string,name:string,endpoint:string,sourceFingerprint:string,catalog:XtreamCatalog){
  return inExclusiveTransaction(database => persistCatalog(database, playlistId, name, endpoint, sourceFingerprint, catalog));
}

/** Staged import, step 1: the source and its Live channels become browsable at once. */
export async function storeXtreamLiveSource(playlistId: string, name: string, endpoint: string, sourceFingerprint: string, live: XtreamSectionCatalog<'live'>) {
  return inExclusiveTransaction(async database => {
    await persistSource(database, playlistId, name, endpoint, sourceFingerprint, deduplicateXtreamCatalog({ ...emptySections, liveStreams: live.items }).liveStreams.length, 'syncing');
    return persistSection(database, playlistId, 'live', live);
  });
}

/** Staged import, next steps: each section commits alone so earlier sections stay usable. */
export async function storeXtreamSection<S extends Exclude<XtreamSection, 'live'>>(playlistId: string, section: S, data: XtreamSectionCatalog<S>) {
  return inExclusiveTransaction(database => persistSection(database, playlistId, section, data));
}

/**
 * Android: a section the Rust core read as it downloaded, written by the core on the transaction's own
 * connection. With `source`, the source row comes first (the Live step).
 */
export async function storeXtreamSectionFromCore(playlistId: string, section: XtreamSectionReaderLike, source?: { name: string; endpoint: string; fingerprint: string; channels: number }) {
  return inExclusiveTransaction(async database => {
    if (!database.storeXtreamSection) throw new Error('The Rust core does not hold this database.');
    if (source) await persistSource(database, playlistId, source.name, source.endpoint, source.fingerprint, source.channels, 'syncing');
    return database.storeXtreamSection(section);
  });
}

export async function finishXtreamStagedImport(playlistId: string, error: string | null) {
  const database = await getDatabase();
  await database.runAsync('UPDATE playlists SET sync_status = ?, last_error = ?, updated_at = ? WHERE id = ?', error ? 'error' : 'ready', error, new Date().toISOString(), playlistId);
}
