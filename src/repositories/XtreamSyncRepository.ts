import { episodesAfter, SERIES_NEWS_DAYS, type EpisodeNumber } from '../services/seriesNews';
import { getDatabase } from '../storage/database';
import { providerPayloadSql, serializeProviderPayload } from './AggregationRepository';
import { withPreparedStatements } from '../storage/preparedStatements';
import { deduplicateXtreamCatalog, type XtreamCatalog, type XtreamEpisode, xtreamArtwork, xtreamProviderOrder, xtreamRating, xtreamTimestamp } from '../services/xtreamClient';
import { createEntitySyncReport, type SyncEntity, type XtreamSyncReport } from '../services/xtreamSync';
import { categoryDisplayName, categorySortKey, channelDisplayName, episodeDisplayName, inferChannelMetadata, mediaDisplayName, naturalSortKey } from '../services/channelPresentation';
import { stableId, xtreamId } from '../utils/ids';

type CategoryRecord = SyncEntity & { name: string; kind: 'live' | 'movie' | 'series'; position: number };
type ChannelRecord = SyncEntity & { categoryId: string | null; name: string; marker: string; tvgId: string | null; logoUrl: string | null; order: number };
type MovieRecord = SyncEntity & { categoryId: string | null; name: string; marker: string; posterUrl: string | null; plot: string | null; releaseYear: number | null; externalId: string; genre: string | null; rating: number | null; backdropUrl: string | null; addedAt: string | null };
type SeriesRecord = SyncEntity & { categoryId: string | null; name: string; posterUrl: string | null; plot: string | null; externalId: string; genre: string | null; rating: number | null; backdropUrl: string | null; releaseYear: number | null; addedAt: string | null };
type EpisodeRecord = SyncEntity & { seriesId: string; season: number; episode: number; name: string; marker: string; duration: number | null };

const signature = (...values: unknown[]) => JSON.stringify(values);
// Kept on each movie row (`list_signature`): a short digest, not the whole list entry again.
const listDigest = (...values: unknown[]) => stableId('l', signature(...values));

/**
 * The series whose episodes a refresh reads again, among those read once and still listed. One
 * request each, and providers throttle: only those whose date in the list moved (or that have none),
 * and those the viewer watched, for their new episodes.
 */
export async function seriesToReadAgain(playlistId: string, catalog: Pick<XtreamCatalog, 'series'>) {
  const database = await getDatabase();
  const listed = new Map(catalog.series.map((item) => [xtreamId('series', `${playlistId}:${item.series_id}`), xtreamTimestamp(item.last_modified)]));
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
  const episodes: EpisodeRecord[] = [...episodeCatalogs.entries()].flatMap(([seriesId, items]) => items.map((item) => {
    const marker = `xtream://series/${item.id}.${item.extension}`;
    const id = xtreamId('episode', `${seriesId}:${item.id}`);
    return { id, seriesId, season: item.season, episode: item.episode, name: item.name, marker, duration: item.durationSeconds, signature: signature(seriesId, item.season, item.episode, item.name, marker, item.durationSeconds) };
  }));

  const [existingCategories, existingChannels, existingMovies, existingSeries, existingEpisodes] = await Promise.all([
    database.getAllAsync<{ id: string; name: string; kind: string; position: number }>('SELECT id, name, kind, position FROM categories WHERE playlist_id = ?', playlistId),
    database.getAllAsync<{ id: string; category_id: string | null; name: string; stream_url: string; tvg_id: string | null; tvg_name: string | null; logo_url: string | null }>('SELECT id, category_id, name, stream_url, tvg_id, tvg_name, logo_url FROM channels WHERE playlist_id = ?', playlistId),
    database.getAllAsync<{ id: string; category_id: string | null; name: string; stream_url: string; poster_url: string | null; plot: string | null; release_year: number | null; external_id: string | null; genre: string | null; rating: number | null; backdrop_url: string | null; added_at: string | null; list_signature: string | null }>('SELECT id, category_id, name, stream_url, poster_url, plot, release_year, external_id, genre, rating, backdrop_url, added_at, list_signature FROM movies WHERE playlist_id = ?', playlistId),
    database.getAllAsync<{ id: string; category_id: string | null; name: string; poster_url: string | null; plot: string | null; external_id: string | null; genre: string | null; rating: number | null; backdrop_url: string | null; release_year: number | null; added_at: string | null }>('SELECT id, category_id, name, poster_url, plot, external_id, genre, rating, backdrop_url, release_year, added_at FROM series WHERE playlist_id = ?', playlistId),
    database.getAllAsync<{ id: string; series_id: string; season_number: number; episode_number: number; name: string; stream_url: string; duration_seconds: number | null }>('SELECT ep.* FROM episodes ep JOIN series s ON s.id = ep.series_id WHERE s.playlist_id = ?', playlistId),
  ]);
  // Episodes are compared for the series read again; a series gone from the list loses its own, and
  // the others keep the episodes read earlier.
  const listedSeries = new Set(series.map((item) => item.id));
  const comparedEpisodes = existingEpisodes.filter((item) => episodeCatalogs.has(item.series_id) || !listedSeries.has(item.series_id));
  const snapshots = {
    categories: existingCategories.map((x) => ({ id: x.id, signature: signature(x.name, x.kind, x.position) })),
    channels: existingChannels.map((x) => ({ id: x.id, signature: signature(x.category_id, x.name, x.stream_url, x.tvg_id, x.tvg_name, x.logo_url) })),
    // What the list said last: details read since (genre, plot...) are not a change of the list.
    movies: existingMovies.map((x) => ({ id: x.id, signature: x.list_signature ?? listDigest(x.category_id, x.name, x.stream_url, x.poster_url, x.plot, x.release_year, x.external_id, x.genre, x.rating, x.backdrop_url, x.added_at) })),
    series: existingSeries.map((x) => ({ id: x.id, signature: signature(x.category_id, x.name, x.poster_url, x.plot, x.external_id, x.genre, x.rating, x.backdrop_url, x.release_year, x.added_at) })),
    episodes: comparedEpisodes.map((x) => ({ id: x.id, signature: signature(x.series_id, x.season_number, x.episode_number, x.name, x.stream_url, x.duration_seconds) })),
  };
  const report: XtreamSyncReport = {
    categories: createEntitySyncReport(snapshots.categories, categories),
    channels: createEntitySyncReport(snapshots.channels, channels),
    movies: createEntitySyncReport(snapshots.movies, movies),
    series: createEntitySyncReport(snapshots.series, series),
    episodes: createEntitySyncReport(snapshots.episodes, episodes),
  };
  const incomingEpisodeIds = new Set(episodes.map((item) => item.id));
  // Episodes after the last one known: the series signals them to whoever follows it.
  const knownEpisodes = new Map<string, EpisodeNumber[]>();
  for (const item of comparedEpisodes) knownEpisodes.set(item.series_id, [...knownEpisodes.get(item.series_id) ?? [], { season: item.season_number, episode: item.episode_number }]);
  const news = [...episodeCatalogs.entries()].flatMap(([seriesId, items]) => {
    const found = episodesAfter(knownEpisodes.get(seriesId) ?? [], items);
    return found ? [{ seriesId, ...found }] : [];
  });

  const write = async (database: Awaited<ReturnType<typeof getDatabase>>) => withPreparedStatements(database, [
    `INSERT INTO categories (id, playlist_id, name, display_name, sort_name, kind, position) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, kind=excluded.kind, position=excluded.position`,
    `INSERT INTO channels (id, playlist_id, category_id, name, display_name, sort_name, stream_url, tvg_id, tvg_name, logo_url, language, country, provider_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id, name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, stream_url=excluded.stream_url, tvg_id=excluded.tvg_id, tvg_name=excluded.tvg_name, logo_url=excluded.logo_url, language=excluded.language, country=excluded.country, provider_order=excluded.provider_order`,
    // Details the list leaves out keep what was read from the movie's own page.
    `INSERT INTO movies (id, playlist_id, category_id, name, display_name, sort_name, stream_url, poster_url, plot, release_year, external_id, genre, rating, backdrop_url, added_at, list_signature) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id, name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, stream_url=excluded.stream_url, poster_url=excluded.poster_url, plot=COALESCE(excluded.plot, movies.plot), release_year=COALESCE(excluded.release_year, movies.release_year), external_id=excluded.external_id, genre=COALESCE(excluded.genre, movies.genre), rating=COALESCE(excluded.rating, movies.rating), backdrop_url=COALESCE(excluded.backdrop_url, movies.backdrop_url), added_at=excluded.added_at, list_signature=excluded.list_signature`,
    `INSERT INTO series (id, playlist_id, category_id, name, display_name, sort_name, poster_url, plot, external_id, genre, rating, backdrop_url, release_year, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id, name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, poster_url=excluded.poster_url, plot=excluded.plot, external_id=excluded.external_id, genre=excluded.genre, rating=excluded.rating, backdrop_url=excluded.backdrop_url, release_year=excluded.release_year, added_at=excluded.added_at`,
    `INSERT INTO episodes (id, series_id, season_number, episode_number, name, display_name, sort_name, stream_url, duration_seconds) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET season_number=excluded.season_number, episode_number=excluded.episode_number, name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, stream_url=excluded.stream_url, duration_seconds=excluded.duration_seconds`,
    providerPayloadSql,
  ], async (statements) => {
      for (const [kind, items] of [['channel', catalog.liveStreams], ['movie', catalog.vodStreams], ['series', catalog.series]] as const) {
        for (const item of items) {
          const provider = 'series_id' in item ? item.series_id : item.stream_id;
          const id = xtreamId(kind, kind === 'channel' ? `${playlistId}:live:${provider}` : `${playlistId}:${provider}`);
          await statements[5]!.executeAsync(playlistId, kind, id, serializeProviderPayload((item as unknown as { rawPayload?: unknown }).rawPayload ?? item));
        }
      }
      for (const item of categories) await statements[0]!.executeAsync(item.id, playlistId, item.name, categoryDisplayName(item.name, item.kind), categorySortKey(item.name, item.kind), item.kind, item.position);
      for (const item of channels) {
        const displayName = channelDisplayName(item.name);
        const rawCategory = item.categoryId ? categoryNames.get(item.categoryId) ?? '' : '';
        const metadata = inferChannelMetadata(item.name, rawCategory);
        await statements[1]!.executeAsync(item.id, playlistId, item.categoryId, item.name, displayName, naturalSortKey(displayName), item.marker, item.tvgId, item.name, item.logoUrl, metadata.language, metadata.country, item.order);
      }
      for (const item of movies) {
        const displayName = mediaDisplayName(item.name);
        await statements[2]!.executeAsync(item.id, playlistId, item.categoryId, item.name, displayName, naturalSortKey(displayName), item.marker, item.posterUrl, item.plot, item.releaseYear, item.externalId, item.genre, item.rating, item.backdropUrl, item.addedAt, item.signature);
      }
      for (const item of series) {
        const displayName = mediaDisplayName(item.name);
        await statements[3]!.executeAsync(item.id, playlistId, item.categoryId, item.name, displayName, naturalSortKey(displayName), item.posterUrl, item.plot, item.externalId, item.genre, item.rating, item.backdropUrl, item.releaseYear, item.addedAt);
      }
      for (const item of episodes) {
        const displayName = episodeDisplayName(item.name, item.season, item.episode);
        await statements[4]!.executeAsync(item.id, item.seriesId, item.season, item.episode, item.name, displayName, naturalSortKey(displayName), item.marker, item.duration);
      }
      for (const [seriesId, items] of episodeCatalogs) for (const item of items) await statements[5]!.executeAsync(playlistId, 'episode', xtreamId('episode', `${seriesId}:${item.id}`), serializeProviderPayload(item.rawPayload ?? item));
      await deleteMissing(database, 'channels', playlistId, snapshots.channels, new Set(channels.map((x) => x.id)));
      await deleteMissing(database, 'movies', playlistId, snapshots.movies, new Set(movies.map((x) => x.id)));
      await deleteMissing(database, 'series', playlistId, snapshots.series, new Set(series.map((x) => x.id)));
      for (const item of snapshots.episodes) if (!incomingEpisodeIds.has(item.id)) await database.runAsync('DELETE FROM episodes WHERE id = ?', item.id);
      // Still shown as new: the first new episode stays the one to start from, the count adds up.
      const foundAt = new Date().toISOString();
      const fresh = new Date(Date.now() - SERIES_NEWS_DAYS * 86_400_000).toISOString();
      for (const item of news) await database.runAsync(`INSERT INTO series_news(series_id, season, episode, count, found_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(series_id) DO UPDATE SET season = CASE WHEN series_news.found_at >= ? THEN series_news.season ELSE excluded.season END,
          episode = CASE WHEN series_news.found_at >= ? THEN series_news.episode ELSE excluded.episode END,
          count = CASE WHEN series_news.found_at >= ? THEN series_news.count + excluded.count ELSE excluded.count END, found_at = excluded.found_at`,
      item.seriesId, item.season, item.episode, item.count, foundAt, fresh, fresh, fresh);
      await deleteMissing(database, 'categories', playlistId, snapshots.categories, new Set(categories.map((x) => x.id)));
      const now = new Date().toISOString();
      await database.runAsync(`UPDATE playlists SET updated_at = ?, last_synced_at = ?, channel_count = ?, sync_status = 'ready', last_error = NULL WHERE id = ?`, now, now, channels.length, playlistId);
  });
  if (database.withExclusiveTransactionAsync) await database.withExclusiveTransactionAsync(tx => write(tx as typeof database));
  else await database.withTransactionAsync(() => write(database));
  return report;
}

async function deleteMissing(database: Awaited<ReturnType<typeof getDatabase>>, table: 'categories' | 'channels' | 'movies' | 'series', playlistId: string, existing: SyncEntity[], incomingIds: Set<string>) {
  for (const item of existing) if (!incomingIds.has(item.id)) await database.runAsync(`DELETE FROM ${table} WHERE id = ? AND playlist_id = ?`, item.id, playlistId);
}
