import { episodesAfter, SERIES_NEWS_DAYS, type EpisodeNumber } from '../services/seriesNews';
import { getDatabase } from '../storage/database';
import { providerPayloadConflict, providerPayloadHead, serializeProviderPayload } from './AggregationRepository';
import { insertRows } from '../storage/preparedStatements';
import { deduplicateXtreamCatalog, type XtreamCatalog, type XtreamEpisode, xtreamArtwork, xtreamProviderOrder, xtreamRating, xtreamTimestamp } from '../services/xtreamClient';
import { createEntitySyncReport, type EntitySyncReport, type SyncEntity, type XtreamSyncReport } from '../services/xtreamSync';
import type { XtreamSectionReaderLike } from 'nexus-core';
import { categoryDisplayName, categorySortKey, channelDisplayName, episodeDisplayName, inferChannelMetadata, mediaDisplayName, naturalSortKey } from '../services/channelPresentation';
import { stableId, xtreamId } from '../utils/ids';

type CategoryRecord = SyncEntity & { name: string; kind: 'live' | 'movie' | 'series'; position: number };
type ChannelRecord = SyncEntity & { categoryId: string | null; name: string; marker: string; tvgId: string | null; logoUrl: string | null; order: number };
type MovieRecord = SyncEntity & { categoryId: string | null; name: string; marker: string; posterUrl: string | null; plot: string | null; releaseYear: number | null; externalId: string; genre: string | null; rating: number | null; backdropUrl: string | null; addedAt: string | null };
type SeriesRecord = SyncEntity & { categoryId: string | null; name: string; posterUrl: string | null; plot: string | null; externalId: string; genre: string | null; rating: number | null; backdropUrl: string | null; releaseYear: number | null; addedAt: string | null };
type EpisodeRecord = SyncEntity & { seriesId: string; season: number; episode: number; name: string; marker: string; duration: number | null };

const signature = (...values: unknown[]) => JSON.stringify(values);
// Kept on each movie row (`list_signature`): a short digest, not the whole list entry again.
export const listDigest = (...values: unknown[]) => stableId('l', signature(...values));

// The columns each upsert writes, in the order of its rows: also those read back to compare.
const CATEGORY_COLUMNS = ['id', 'playlist_id', 'name', 'display_name', 'sort_name', 'kind', 'position'] as const;
const CHANNEL_COLUMNS = ['id', 'playlist_id', 'category_id', 'name', 'display_name', 'sort_name', 'stream_url', 'tvg_id', 'tvg_name', 'logo_url', 'language', 'country', 'provider_order'] as const;
const MOVIE_COLUMNS = ['id', 'playlist_id', 'category_id', 'name', 'display_name', 'sort_name', 'stream_url', 'poster_url', 'plot', 'release_year', 'external_id', 'genre', 'rating', 'backdrop_url', 'added_at', 'list_signature'] as const;
/** Kept from the movie's own page when the list leaves them out (`COALESCE` in the upsert). */
const MOVIE_DETAIL_COLUMNS: ReadonlySet<string> = new Set(['plot', 'release_year', 'genre', 'rating', 'backdrop_url']);
const SERIES_COLUMNS = ['id', 'playlist_id', 'category_id', 'name', 'display_name', 'sort_name', 'poster_url', 'plot', 'external_id', 'genre', 'rating', 'backdrop_url', 'release_year', 'added_at'] as const;
const EPISODE_COLUMNS = ['id', 'series_id', 'season_number', 'episode_number', 'name', 'display_name', 'sort_name', 'stream_url', 'duration_seconds'] as const;

type Cell = string | number | null;
/**
 * The rows an upsert would change: new, or with a column whose value differs from the stored one.
 * A `kept` column written as null keeps the stored value, so it is no change.
 */
function changedRows<T extends { id: string }>(items: readonly T[], stored: ReadonlyMap<string, Record<string, unknown>>, columns: readonly string[], row: (item: T) => readonly (Cell | undefined)[], kept: ReadonlySet<string> = new Set()) {
  const changed: Cell[][] = [];
  for (const item of items) {
    const values = row(item).map((value) => value ?? null);
    const previous = stored.get(item.id);
    if (!previous || columns.some((column, index) => values[index] !== (previous[column] ?? null) && !(values[index] === null && kept.has(column)))) changed.push(values);
  }
  return changed;
}

/**
 * The series whose episodes a refresh reads again, among those read once and still listed. One
 * request each, and providers throttle: only those whose date in the list moved (or that have none),
 * and those the viewer watched, for their new episodes.
 */
export async function seriesToReadAgain(playlistId: string, catalog: Pick<XtreamCatalog, 'series'> | ReadonlyMap<string, string | null>) {
  const database = await getDatabase();
  const listed = catalog instanceof Map ? catalog as ReadonlyMap<string, string | null> : listedXtreamSeries(playlistId, (catalog as Pick<XtreamCatalog, 'series'>).series);
  const stored = await database.getAllAsync<{ id: string; external_id: string | null; added_at: string | null; watched: number }>(
    `SELECT s.id, s.external_id, s.added_at, EXISTS(SELECT 1 FROM episodes ep JOIN watch_history h ON h.media_kind = 'episode' AND h.media_id = ep.id
      WHERE ep.series_id = s.id) AS watched FROM series s WHERE s.playlist_id = ? AND EXISTS(SELECT 1 FROM episodes ep WHERE ep.series_id = s.id)`,
    playlistId,
  );
  return stored.flatMap((item) => {
    const modified = listed.get(item.id);
    if (!item.external_id || modified === undefined) return [];
    return item.watched || !modified || modified !== item.added_at ? [{ id: item.id, externalId: item.external_id }] : [];
  });
}

/** Each listed series' id and its date in the list, as `seriesToReadAgain` compares them. */
export function listedXtreamSeries(playlistId: string, series: XtreamCatalog['series']): ReadonlyMap<string, string | null> {
  return new Map(series.map((item) => [xtreamId('series', `${playlistId}:${item.series_id}`), xtreamTimestamp(item.last_modified)]));
}

type DB = Awaited<ReturnType<typeof getDatabase>>;

/**
 * The episodes of the series read again, inside the refresh's transaction: compared with those stored,
 * written when changed, and the new ones signalled (`series_news`). A series gone from the list
 * (`listedSeries`) loses its own; the others keep the episodes read earlier.
 */
type StoredEpisode = { id: string; series_id: string; season_number: number; episode_number: number; name: string; stream_url: string; duration_seconds: number | null };

/** Read before the series are written: those gone take their episodes out of this join. */
const storedEpisodes = (database: DB, playlistId: string) => database.getAllAsync<StoredEpisode>('SELECT ep.* FROM episodes ep JOIN series s ON s.id = ep.series_id WHERE s.playlist_id = ?', playlistId);

async function syncEpisodes(database: DB, playlistId: string, existingEpisodes: StoredEpisode[], listedSeries: ReadonlySet<string>, episodeCatalogs: Map<string, XtreamEpisode[]>): Promise<EntitySyncReport> {
  const episodes: EpisodeRecord[] = [...episodeCatalogs.entries()].flatMap(([seriesId, items]) => items.map((item) => {
    const marker = `xtream://series/${item.id}.${item.extension}`;
    const id = xtreamId('episode', `${seriesId}:${item.id}`);
    return { id, seriesId, season: item.season, episode: item.episode, name: item.name, marker, duration: item.durationSeconds, signature: signature(seriesId, item.season, item.episode, item.name, marker, item.durationSeconds) };
  }));
  const comparedEpisodes = existingEpisodes.filter((item) => episodeCatalogs.has(item.series_id) || !listedSeries.has(item.series_id));
  const snapshot = comparedEpisodes.map((x) => ({ id: x.id, signature: signature(x.series_id, x.season_number, x.episode_number, x.name, x.stream_url, x.duration_seconds) }));
  const report = createEntitySyncReport(snapshot, episodes);
  const incomingEpisodeIds = new Set(episodes.map((item) => item.id));
  // Episodes after the last one known: the series signals them to whoever follows it.
  const knownEpisodes = new Map<string, EpisodeNumber[]>();
  for (const item of comparedEpisodes) knownEpisodes.set(item.series_id, [...knownEpisodes.get(item.series_id) ?? [], { season: item.season_number, episode: item.episode_number }]);
  const news = [...episodeCatalogs.entries()].flatMap(([seriesId, items]) => {
    const found = episodesAfter(knownEpisodes.get(seriesId) ?? [], items);
    return found ? [{ seriesId, ...found }] : [];
  });
  const episodeRows = changedRows(episodes, new Map(existingEpisodes.map((row) => [row.id, row as Record<string, unknown>])), EPISODE_COLUMNS, (item) => {
    const displayName = episodeDisplayName(item.name, item.season, item.episode);
    return [item.id, item.seriesId, item.season, item.episode, item.name, displayName, naturalSortKey(displayName), item.marker, item.duration];
  });
  await insertRows(database, `INSERT INTO episodes (${EPISODE_COLUMNS.join(', ')})`, episodeRows, (row) => row,
    `ON CONFLICT(id) DO UPDATE SET season_number=excluded.season_number, episode_number=excluded.episode_number, name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, stream_url=excluded.stream_url, duration_seconds=excluded.duration_seconds`);
  await insertRows(database, providerPayloadHead, [...episodeCatalogs].flatMap(([seriesId, items]) => items.map((item) => ({ seriesId, item }))),
    ({ seriesId, item }) => [playlistId, 'episode', xtreamId('episode', `${seriesId}:${item.id}`), serializeProviderPayload(item.rawPayload ?? item)], providerPayloadConflict);
  await deleteIds(database, 'DELETE FROM episodes WHERE id IN', snapshot.filter((item) => !incomingEpisodeIds.has(item.id)).map((item) => item.id));
  // Still shown as new: the first new episode stays the one to start from, the count adds up.
  const foundAt = new Date().toISOString();
  const fresh = new Date(Date.now() - SERIES_NEWS_DAYS * 86_400_000).toISOString();
  for (const item of news) await database.runAsync(`INSERT INTO series_news(series_id, season, episode, count, found_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(series_id) DO UPDATE SET season = CASE WHEN series_news.found_at >= ? THEN series_news.season ELSE excluded.season END,
      episode = CASE WHEN series_news.found_at >= ? THEN series_news.episode ELSE excluded.episode END,
      count = CASE WHEN series_news.found_at >= ? THEN series_news.count + excluded.count ELSE excluded.count END, found_at = excluded.found_at`,
  item.seriesId, item.season, item.episode, item.count, foundAt, fresh, fresh, fresh);
  return report;
}

async function markSynced(database: DB, playlistId: string, channels: number) {
  const now = new Date().toISOString();
  await database.runAsync(`UPDATE playlists SET updated_at = ?, last_synced_at = ?, channel_count = ?, sync_status = 'ready', last_error = NULL WHERE id = ?`, now, now, channels, playlistId);
}

async function inRefreshTransaction(write: (database: DB) => Promise<void>) {
  const database = await getDatabase();
  if (database.withExclusiveTransactionAsync) await database.withExclusiveTransactionAsync(tx => write(tx as DB));
  else await database.withTransactionAsync(() => write(database));
}

/**
 * Android: a refresh from the three lists the Rust core read as they downloaded. The core compares them
 * with the stored rows and writes what changed; the episodes follow, all in one transaction.
 */
export async function syncXtreamCatalogFromCore(playlistId: string, lists: { live: XtreamSectionReaderLike; movies: XtreamSectionReaderLike; series: XtreamSectionReaderLike },
  channels: number, listedSeries: ReadonlySet<string>, episodeCatalogs: Map<string, XtreamEpisode[]>): Promise<XtreamSyncReport> {
  let report: XtreamSyncReport | undefined;
  await inRefreshTransaction(async (database) => {
    if (!database.refreshXtreamCatalog) throw new Error('The Rust core does not hold this database.');
    const existingEpisodes = await storedEpisodes(database, playlistId);
    const changes = await database.refreshXtreamCatalog(lists.live, lists.movies, lists.series);
    const episodes = await syncEpisodes(database, playlistId, existingEpisodes, listedSeries, episodeCatalogs);
    await markSynced(database, playlistId, channels);
    report = { ...changes, episodes };
  });
  return report!;
}

export async function syncXtreamCatalog(playlistId: string, catalog: XtreamCatalog, episodeCatalogs: Map<string, XtreamEpisode[]>): Promise<XtreamSyncReport> {
  const clean = deduplicateXtreamCatalog(catalog);
  const database = await getDatabase();
  const categories: CategoryRecord[] = [];
  const categoryIds = new Map<string, string>();
  const addCategories = (items: { category_id: string; category_name: string }[], kind: CategoryRecord['kind']) => items.forEach((item, position) => {
    const id = xtreamId('category', `${playlistId}:${kind}:${item.category_id}`);
    const name = item.category_name || 'Sans catégorie';
    categoryIds.set(`${kind}:${item.category_id}`, id);
    categories.push({ id, name, kind, position, signature: signature(name, kind, position) });
  });
  addCategories(clean.liveCategories, 'live');
  addCategories(clean.vodCategories, 'movie');
  addCategories(clean.seriesCategories, 'series');
  const categoryNames = new Map(categories.map((item) => [item.id, item.name]));

  const channels: ChannelRecord[] = clean.liveStreams.map((item, index) => {
    const categoryId = categoryIds.get(`live:${item.category_id}`) ?? null;
    const marker = `xtream://live/${item.stream_id}.${item.container_extension || 'ts'}`;
    const tvgId = item.epg_channel_id || null;
    const logoUrl = item.stream_icon || null;
    const order = xtreamProviderOrder(item, index);
    // The same fields as the stored rows: with the position in the list added, every channel read as modified.
    // A channel removed upstream shifts the provider's numbers of all the others: a new order, not a change.
    return { id: xtreamId('channel', `${playlistId}:live:${item.stream_id}`), categoryId, name: item.name, marker, tvgId, logoUrl, order, signature: signature(categoryId, item.name, marker, tvgId, item.name, logoUrl) };
  });
  const movies: MovieRecord[] = clean.vodStreams.map((item) => {
    const categoryId = categoryIds.get(`movie:${item.category_id}`) ?? null;
    const marker = `xtream://movie/${item.stream_id}.${item.container_extension || 'mp4'}`;
    const posterUrl = item.stream_icon || null;
    const plot = item.plot || null;
    const releaseYear = Number.parseInt(item.releaseDate?.slice(0, 4) || '', 10) || null;
    const genre = item.genre?.trim() || null; const rating = xtreamRating(item.rating); const backdropUrl = xtreamArtwork(item.backdrop_path); const addedAt = xtreamTimestamp(item.added);
    return { id: xtreamId('movie', `${playlistId}:${item.stream_id}`), categoryId, name: item.name, marker, posterUrl, plot, releaseYear, externalId: String(item.stream_id), genre, rating, backdropUrl, addedAt, signature: listDigest(categoryId, item.name, marker, posterUrl, plot, releaseYear, String(item.stream_id), genre, rating, backdropUrl, addedAt) };
  });
  const series: SeriesRecord[] = clean.series.map((item) => {
    const categoryId = categoryIds.get(`series:${item.category_id}`) ?? null;
    const posterUrl = item.cover || null;
    const plot = item.plot || null;
    const genre = item.genre?.trim() || null; const rating = xtreamRating(item.rating); const backdropUrl = xtreamArtwork(item.backdrop_path); const releaseYear = Number.parseInt(item.releaseDate?.slice(0, 4) || '', 10) || null; const addedAt = xtreamTimestamp(item.last_modified);
    return { id: xtreamId('series', `${playlistId}:${item.series_id}`), categoryId, name: item.name, posterUrl, plot, externalId: String(item.series_id), genre, rating, backdropUrl, releaseYear, addedAt, signature: signature(categoryId, item.name, posterUrl, plot, String(item.series_id), genre, rating, backdropUrl, releaseYear, addedAt) };
  });

  const [existingCategories, existingChannels, existingMovies, existingSeries, existingEpisodes] = await Promise.all([
    database.getAllAsync<{ id: string; name: string; kind: string; position: number }>(`SELECT ${CATEGORY_COLUMNS.join(', ')} FROM categories WHERE playlist_id = ?`, playlistId),
    database.getAllAsync<{ id: string; category_id: string | null; name: string; stream_url: string; tvg_id: string | null; tvg_name: string | null; logo_url: string | null }>(`SELECT ${CHANNEL_COLUMNS.join(', ')} FROM channels WHERE playlist_id = ?`, playlistId),
    database.getAllAsync<{ id: string; category_id: string | null; name: string; stream_url: string; poster_url: string | null; plot: string | null; release_year: number | null; external_id: string | null; genre: string | null; rating: number | null; backdrop_url: string | null; added_at: string | null; list_signature: string | null }>(`SELECT ${MOVIE_COLUMNS.join(', ')} FROM movies WHERE playlist_id = ?`, playlistId),
    database.getAllAsync<{ id: string; category_id: string | null; name: string; poster_url: string | null; plot: string | null; external_id: string | null; genre: string | null; rating: number | null; backdrop_url: string | null; release_year: number | null; added_at: string | null }>(`SELECT ${SERIES_COLUMNS.join(', ')} FROM series WHERE playlist_id = ?`, playlistId),
    storedEpisodes(database, playlistId),
  ]);
  const snapshots = {
    categories: existingCategories.map((x) => ({ id: x.id, signature: signature(x.name, x.kind, x.position) })),
    channels: existingChannels.map((x) => ({ id: x.id, signature: signature(x.category_id, x.name, x.stream_url, x.tvg_id, x.tvg_name, x.logo_url) })),
    // What the list said last: details read since (genre, plot...) are not a change of the list.
    movies: existingMovies.map((x) => ({ id: x.id, signature: x.list_signature ?? listDigest(x.category_id, x.name, x.stream_url, x.poster_url, x.plot, x.release_year, x.external_id, x.genre, x.rating, x.backdrop_url, x.added_at) })),
    series: existingSeries.map((x) => ({ id: x.id, signature: signature(x.category_id, x.name, x.poster_url, x.plot, x.external_id, x.genre, x.rating, x.backdrop_url, x.release_year, x.added_at) })),
  };
  const report: Omit<XtreamSyncReport, 'episodes'> = {
    categories: createEntitySyncReport(snapshots.categories, categories),
    channels: createEntitySyncReport(snapshots.channels, channels),
    movies: createEntitySyncReport(snapshots.movies, movies),
    series: createEntitySyncReport(snapshots.series, series),
  };

  // Only the rows a refresh would change are written, several hundred per native call. A row is
  // compared on every column the upsert writes, those the app derives (display name, sort key,
  // language...) included: a new rule of presentation still reaches every row.
  const stored = (rows: readonly object[]) => new Map(rows.map((row) => [(row as { id: string }).id, row as Record<string, unknown>]));
  const categoryRows = changedRows(categories, stored(existingCategories), CATEGORY_COLUMNS, (item) => [item.id, playlistId, item.name, categoryDisplayName(item.name, item.kind), categorySortKey(item.name, item.kind), item.kind, item.position]);
  const channelRows = changedRows(channels, stored(existingChannels), CHANNEL_COLUMNS, (item) => {
    const displayName = channelDisplayName(item.name);
    const rawCategory = item.categoryId ? categoryNames.get(item.categoryId) ?? '' : '';
    const metadata = inferChannelMetadata(item.name, rawCategory);
    return [item.id, playlistId, item.categoryId, item.name, displayName, naturalSortKey(displayName), item.marker, item.tvgId, item.name, item.logoUrl, metadata.language, metadata.country, item.order];
  });
  const movieRows = changedRows(movies, stored(existingMovies), MOVIE_COLUMNS, (item) => {
    const displayName = mediaDisplayName(item.name);
    return [item.id, playlistId, item.categoryId, item.name, displayName, naturalSortKey(displayName), item.marker, item.posterUrl, item.plot, item.releaseYear, item.externalId, item.genre, item.rating, item.backdropUrl, item.addedAt, item.signature];
  }, MOVIE_DETAIL_COLUMNS);
  const seriesRows = changedRows(series, stored(existingSeries), SERIES_COLUMNS, (item) => {
    const displayName = mediaDisplayName(item.name);
    return [item.id, playlistId, item.categoryId, item.name, displayName, naturalSortKey(displayName), item.posterUrl, item.plot, item.externalId, item.genre, item.rating, item.backdropUrl, item.releaseYear, item.addedAt];
  });
  // The provider's own entries go to SQLite whole, which keeps those that did not change (see
  // providerPayloadConflict): hashing them in JavaScript cost more than the writes it saved.
  const payloadRow = (kind: 'channel' | 'movie' | 'series', item: XtreamCatalog['liveStreams'][number] | XtreamCatalog['vodStreams'][number] | XtreamCatalog['series'][number]) => {
    const provider = 'series_id' in item ? item.series_id : item.stream_id;
    const id = xtreamId(kind, kind === 'channel' ? `${playlistId}:live:${provider}` : `${playlistId}:${provider}`);
    return [playlistId, kind, id, serializeProviderPayload((item as unknown as { rawPayload?: unknown }).rawPayload ?? item)];
  };
  let episodes: EntitySyncReport | undefined;
  const write = async (database: DB) => {
      for (const [kind, items] of [['channel', catalog.liveStreams], ['movie', catalog.vodStreams], ['series', catalog.series]] as const) {
        await insertRows<(typeof items)[number]>(database, providerPayloadHead, items, (item) => payloadRow(kind, item), providerPayloadConflict);
      }
      await insertRows(database, `INSERT INTO categories (${CATEGORY_COLUMNS.join(', ')})`, categoryRows, (row) => row,
        `ON CONFLICT(id) DO UPDATE SET name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, kind=excluded.kind, position=excluded.position`);
      await insertRows(database, `INSERT INTO channels (${CHANNEL_COLUMNS.join(', ')})`, channelRows, (row) => row,
        `ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id, name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, stream_url=excluded.stream_url, tvg_id=excluded.tvg_id, tvg_name=excluded.tvg_name, logo_url=excluded.logo_url, language=excluded.language, country=excluded.country, provider_order=excluded.provider_order`);
      // Details the list leaves out keep what was read from the movie's own page.
      await insertRows(database, `INSERT INTO movies (${MOVIE_COLUMNS.join(', ')})`, movieRows, (row) => row,
        `ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id, name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, stream_url=excluded.stream_url, poster_url=excluded.poster_url, plot=COALESCE(excluded.plot, movies.plot), release_year=COALESCE(excluded.release_year, movies.release_year), external_id=excluded.external_id, genre=COALESCE(excluded.genre, movies.genre), rating=COALESCE(excluded.rating, movies.rating), backdrop_url=COALESCE(excluded.backdrop_url, movies.backdrop_url), added_at=excluded.added_at, list_signature=excluded.list_signature`);
      await insertRows(database, `INSERT INTO series (${SERIES_COLUMNS.join(', ')})`, seriesRows, (row) => row,
        `ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id, name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, poster_url=excluded.poster_url, plot=excluded.plot, external_id=excluded.external_id, genre=excluded.genre, rating=excluded.rating, backdrop_url=excluded.backdrop_url, release_year=excluded.release_year, added_at=excluded.added_at`);
      await deleteMissing(database, 'channels', playlistId, snapshots.channels, new Set(channels.map((x) => x.id)));
      await deleteMissing(database, 'movies', playlistId, snapshots.movies, new Set(movies.map((x) => x.id)));
      await deleteMissing(database, 'series', playlistId, snapshots.series, new Set(series.map((x) => x.id)));
      await deleteMissing(database, 'categories', playlistId, snapshots.categories, new Set(categories.map((x) => x.id)));
      episodes = await syncEpisodes(database, playlistId, existingEpisodes, new Set(series.map((item) => item.id)), episodeCatalogs);
      await markSynced(database, playlistId, channels.length);
  };
  await inRefreshTransaction(write);
  return { ...report, episodes: episodes! };
}

async function deleteMissing(database: Awaited<ReturnType<typeof getDatabase>>, table: 'categories' | 'channels' | 'movies' | 'series', playlistId: string, existing: SyncEntity[], incomingIds: Set<string>) {
  await deleteIds(database, `DELETE FROM ${table} WHERE playlist_id = ? AND id IN`, existing.filter((item) => !incomingIds.has(item.id)).map((item) => item.id), [playlistId]);
}

/** One DELETE per 900 ids, the leading values bound first (`WHERE playlist_id = ? AND id IN`). */
async function deleteIds(database: Awaited<ReturnType<typeof getDatabase>>, head: string, ids: readonly string[], leading: readonly string[] = []) {
  for (let index = 0; index < ids.length; index += 900) {
    const chunk = ids.slice(index, index + 900);
    await database.runAsync(`${head} (${chunk.map(() => '?').join(',')})`, ...leading, ...chunk);
  }
}
