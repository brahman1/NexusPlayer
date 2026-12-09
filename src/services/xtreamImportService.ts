import { withBackgroundWork } from './backgroundWork';
import { finishXtreamStagedImport } from '../repositories/XtreamImportRepository';
import { downloadXtreamCatalog, downloadXtreamSection } from './xtreamSectionDownload';
import { seriesToReadAgain } from '../repositories/XtreamSyncRepository';
import { Platform } from 'react-native';
import { deleteCredentials, loadCredentials, saveCredentials } from '../storage/credentialVault';
import { getDatabase } from '../storage/database';
import { createId, stableId, xtreamId } from '../utils/ids';
import { fetchXtreamCatalog, fetchXtreamSeriesEpisodes, fetchXtreamVodInfo, normalizeXtreamServer, readXtreamAccount, readXtreamServerOffset, verifyXtreamAccount, XtreamAccountError, xtreamMediaUrl } from './xtreamClient';
import { subscriptions } from '../storage/subscriptions';
import type { SubscriptionStatus } from './subscriptionStatus';
import { preferences } from '../storage/preferences';
import { liveMarkerCandidates } from './playbackStrategy';
import type { Channel, Playlist, XtreamCredentials } from '../types/domain';
import { episodeDisplayName, naturalSortKey } from './channelPresentation';
import { translate } from '../i18n';
import { invalidateCatalogData } from './catalogInvalidation';
import { beginImportMarks, perfMark } from './perfMarkers';
import { sumXtreamSyncReport } from './xtreamSync';
import { syncXtreamGuides } from './xtreamGuide';
import { aggregationRepository, providerPayloadConflict, providerPayloadHead, serializeProviderPayload } from '../repositories/AggregationRepository';
import { insertRows } from '../storage/preparedStatements';
import { movieDetails, type MovieDetails } from '../repositories/movieDetails';

type XtreamAccess = { endpoint: string; credentials: XtreamCredentials };
const xtreamAccessCache = new Map<string, Promise<XtreamAccess>>();
const resolvedMediaCache = new Map<string, { expiresAt: number; value: Promise<string> }>();
const RESOLVED_MEDIA_TTL_MS = 5 * 60 * 1000;

function cacheXtreamAccess(playlistId: string, endpoint: string, credentials: XtreamCredentials) {
  xtreamAccessCache.set(playlistId, Promise.resolve({ endpoint, credentials }));
}

async function loadXtreamAccess(playlistId: string): Promise<XtreamAccess> {
  const cached = xtreamAccessCache.get(playlistId);
  if (cached) return cached;
  const pending = Promise.all([
    getDatabase().then((database) => database.getFirstAsync<{ endpoint: string }>('SELECT endpoint FROM playlists WHERE id = ?', playlistId)),
    loadCredentials(playlistId),
  ]).then(([source, credentials]) => {
    if (!source?.endpoint || !credentials || !('username' in credentials)) throw new Error(translate('Identifiants Xtream indisponibles sur cet appareil.', 'Xtream credentials are unavailable on this device.'));
    return { endpoint: source.endpoint, credentials };
  }).catch((error) => {
    xtreamAccessCache.delete(playlistId);
    throw error;
  });
  xtreamAccessCache.set(playlistId, pending);
  return pending;
}

export type XtreamImportStage = 'connecting' | 'live' | 'live-saving' | 'movies' | 'series' | 'done';
export type XtreamImportProgress = { stage: XtreamImportStage; playlistId?: string; channels: number; movies: number; series: number };
/** Raised when Live is installed but a later section failed: the source stays usable and can be refreshed. */
export class XtreamPartialImportError extends Error {
  constructor(readonly playlistId: string, readonly counts: { channels: number; movies: number; series: number }, readonly cause: unknown) {
    super(translate('Le Live est installé, mais l’import des films ou séries a échoué. Actualisez la source pour réessayer.', 'Live is installed, but importing movies or series failed. Refresh the source to retry.'));
    this.name = 'XtreamPartialImportError';
  }
}

/**
 * Staged import: Live is committed first and browsable while movies, then series,
 * download and commit one after another. Sections are fetched sequentially so a TV
 * never holds two large provider bodies at once.
 */
export async function importXtream(name: string, serverUrl: string, credentials: XtreamCredentials, onProgress?: (progress: XtreamImportProgress) => void) {
  return withBackgroundWork(() => importXtreamNow(name, serverUrl, credentials, onProgress));
}

async function importXtreamNow(name: string, serverUrl: string, credentials: XtreamCredentials, onProgress?: (progress: XtreamImportProgress) => void) {
  const endpoint = normalizeXtreamServer(serverUrl);
  const playlistId = createId('playlist2');
  const counts = { channels: 0, movies: 0, series: 0 };
  const report = (stage: XtreamImportStage, id?: string) => onProgress?.({ stage, playlistId: id, ...counts });
  const startedAt = Date.now();
  beginImportMarks('xtream', startedAt);
  report('connecting');
  const account = await verifyXtreamAccount(endpoint, credentials);
  perfMark('account', startedAt);
  report('live');
  const live = await downloadXtreamSection(playlistId, endpoint, credentials, 'live');
  perfMark('live-downloaded', startedAt);
  // Saving tens of thousands of channels takes a while: the viewer sees how many came.
  counts.channels = live.count;
  report('live-saving');
  counts.channels = await live.save({ name, endpoint, fingerprint: stableId('xtream-source', `${endpoint}\0${credentials.username}`) });
  perfMark('live-ready', startedAt, { channels: counts.channels });
  subscriptions.set(playlistId, account);
  try { await saveCredentials(playlistId, credentials); cacheXtreamAccess(playlistId, endpoint, credentials); }
  catch (error) { await getDatabase().then((db) => db.runAsync('DELETE FROM playlists WHERE id = ?', playlistId)); throw error; }
  // The channels show at once and their pass starts (classification, then the word index): a channel can be
  // searched before the movies arrive.
  invalidateCatalogData();
  try {
    report('movies', playlistId);
    const movies = await downloadXtreamSection(playlistId, endpoint, credentials, 'vod');
    perfMark('movies-downloaded', startedAt, { movies: movies.count });
    // Written while the Live pass runs, the movies would change the catalog under it and make it start over.
    await aggregationRepository.idle();
    counts.movies = await movies.save();
    perfMark('movies-ready', startedAt, { movies: counts.movies });
    // No pass between the movies and the series: one pass classifies both, once the series are written.
    report('series', playlistId);
    counts.series = await (await downloadXtreamSection(playlistId, endpoint, credentials, 'series')).save();
  } catch (error) {
    const partial = new XtreamPartialImportError(playlistId, { ...counts }, error);
    // The first import has already left its screen for the welcome one: the log is where a failure shows at once.
    console.warn(`import:xtream: ${partial.message} ${error instanceof Error ? error.message : String(error)}`);
    // The source row keeps the error for the Sources screen; a failure here must not hide the original one.
    try { await finishXtreamStagedImport(playlistId, partial.message); } catch { /* keep the import error */ }
    invalidateCatalogData();
    throw partial;
  }
  await finishXtreamStagedImport(playlistId, null);
  perfMark('catalog-ready', startedAt, { series: counts.series });
  invalidateCatalogData();
  // The guide comes last: one more download, after the catalog the user is waiting for.
  void syncXtreamGuides().catch(() => undefined);
  report('done', playlistId);
  return { playlistId, ...counts };
}

/** Where a refresh stands: the lists downloaded, the series read again one by one, then the catalog saved. */
export type RefreshStep = { stage: 'download' } | { stage: 'episodes'; done: number; total: number } | { stage: 'saving' };

export async function refreshXtreamPlaylist(playlist: Playlist, onStep?: (step: RefreshStep) => void) {
  return withBackgroundWork(() => refreshXtreamPlaylistNow(playlist, onStep));
}

async function refreshXtreamPlaylistNow(playlist: Playlist, onStep?: (step: RefreshStep) => void) {
  await aggregationRepository.ensure();
  if (playlist.sourceKind !== 'xtream' || !playlist.endpoint) throw new Error(translate('Cette source Xtream ne peut pas être actualisée.', 'This Xtream source cannot be refreshed.'));
  const credentials = await loadCredentials(playlist.id);
  if (!credentials || !('username' in credentials)) throw new Error(translate('Identifiants Xtream indisponibles sur cet appareil.', 'Xtream credentials are unavailable on this device.'));
  const database = await getDatabase();
  await database.runAsync(`UPDATE playlists SET sync_status = 'syncing', last_error = NULL WHERE id = ?`, playlist.id);
  const startedAt = Date.now();
  beginImportMarks('refresh', startedAt);
  try {
    onStep?.({ stage: 'download' });
    const catalog = await downloadXtreamCatalog(playlist.id, playlist.endpoint, credentials, (status) => subscriptions.set(playlist.id, status));
    perfMark('refresh-downloaded', startedAt, catalog.counts);
    const episodeCatalogs = new Map<string, Awaited<ReturnType<typeof fetchXtreamSeriesEpisodes>>>();
    try {
      const again = await seriesToReadAgain(playlist.id, catalog.listedSeries);
      for (const [done, item] of again.entries()) {
        onStep?.({ stage: 'episodes', done, total: again.length });
        episodeCatalogs.set(item.id, await fetchXtreamSeriesEpisodes(playlist.endpoint, credentials, item.externalId));
      }
      perfMark('refresh-episodes', startedAt, { series: again.length });
    } catch (error) {
      catalog.release();
      throw error;
    }
    onStep?.({ stage: 'saving' });
    const savingAt = Date.now();
    const result = await catalog.save(episodeCatalogs);
    // A whole catalog is now saved: an unfinished first import has nothing left to resume.
    await database.runAsync('DELETE FROM import_checkpoints WHERE playlist_id = ?', playlist.id);
    const changes = sumXtreamSyncReport(result);
    perfMark('refresh-saved', savingAt, { added: changes.added, modified: changes.modified, removed: changes.removed, unchanged: changes.unchanged });
    perfMark('refresh-done', startedAt);
    invalidateCatalogData();
    return result;
  } catch (error) {
    // A refused account says why on the source card (expired, suspended, wrong password).
    if (error instanceof XtreamAccountError) {
      subscriptions.set(playlist.id, error.status);
      await database.runAsync(`UPDATE playlists SET sync_status = 'error', last_error = ? WHERE id = ?`, error.message, playlist.id);
      throw error;
    }
    await database.runAsync(`UPDATE playlists SET sync_status = 'error', last_error = ? WHERE id = ?`, translate('Synchronisation Xtream impossible. Le dernier catalogue valide a été conservé.', 'Unable to sync Xtream. The latest valid catalog was kept.'), playlist.id);
    throw error;
  }
}

export async function resolveXtreamChannelCandidates(channel: Channel): Promise<Channel[]> {
  if (!channel.streamUrl.startsWith('xtream://')) return [channel];
  const { endpoint, credentials } = await loadXtreamAccess(channel.playlistId);
  return liveMarkerCandidates(channel.streamUrl, Platform.OS, preferences.getLiveFormat(channel.playlistId)).map((marker) => ({ ...channel, streamUrl: xtreamMediaUrl(endpoint, credentials, marker) }));
}

const serverOffsets = new Map<string, Promise<number>>();
/** The address of a programme's replay (`xtream://timeshift/…`): the server's clock is read once per source. */
export async function resolveXtreamReplay(playlistId: string, marker: string) {
  const { endpoint, credentials } = await loadXtreamAccess(playlistId);
  let offset = serverOffsets.get(playlistId);
  if (!offset) {
    offset = readXtreamServerOffset(endpoint, credentials).catch(() => { serverOffsets.delete(playlistId); return 0; });
    serverOffsets.set(playlistId, offset);
  }
  return xtreamMediaUrl(endpoint, credentials, marker, await offset);
}

export function compatibleLiveMarker(marker: string, platform: string) {
  return liveMarkerCandidates(marker, platform)[0];
}

export async function resolveXtreamMedia(playlistId: string, marker: string) {
  if (!marker.startsWith('xtream://')) return marker;
  const key = `${playlistId}\0${marker}`;
  const cached = resolvedMediaCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const value = loadXtreamAccess(playlistId)
    .then(({ endpoint, credentials }) => xtreamMediaUrl(endpoint, credentials, marker))
    .catch((error) => {
      resolvedMediaCache.delete(key);
      throw error;
    });
  resolvedMediaCache.set(key, { expiresAt: Date.now() + RESOLVED_MEDIA_TTL_MS, value });
  if (resolvedMediaCache.size > 32) resolvedMediaCache.delete(resolvedMediaCache.keys().next().value!);
  return value;
}

export function prefetchXtreamMedia(playlistId: string, marker: string) {
  return resolveXtreamMedia(playlistId, marker).then(() => undefined);
}

/**
 * Genre, plot, rating, cast and length of an Xtream movie, read from `get_vod_info` (the movie list has
 * none). One request per movie: `genre` NULL means "never read". Null when there is nothing to read:
 * not an Xtream movie, already read, or no credentials on this device. Network failures throw.
 */
export async function fetchXtreamMovieDetails(movieId: string): Promise<MovieDetails | null> {
  const database = await getDatabase();
  const movie = await database.getFirstAsync<{ playlist_id: string; stream_url: string; genre: string | null }>('SELECT playlist_id, stream_url, genre FROM movies WHERE id = ?', movieId);
  const vodId = movie?.stream_url.match(/^xtream:\/\/movie\/(\d+)/)?.[1];
  if (!movie || movie.genre !== null || !vodId) return null;
  const access = await loadXtreamAccess(movie.playlist_id).catch(() => null);
  if (!access) return null;
  return { movieId, info: await fetchXtreamVodInfo(access.endpoint, access.credentials, vodId) };
}

/**
 * The details of a movie opened by the viewer. The genre classifies it at once; the catalog rows
 * show it after the next revision (`movieDetails.publish`), the page itself reads it again.
 */
export async function syncXtreamMovieDetails(movieId: string) {
  const details = await fetchXtreamMovieDetails(movieId);
  if (!details) return false;
  await movieDetails.save([details]);
  void movieDetails.publish().catch(() => undefined);
  return Boolean(details.info);
}

export async function syncXtreamSeriesEpisodes(seriesId: string) {
  const database = await getDatabase();
  const source = await database.getFirstAsync<{ playlist_id: string; external_id: string | null; endpoint: string }>(`SELECT s.playlist_id, s.external_id, p.endpoint FROM series s JOIN playlists p ON p.id = s.playlist_id WHERE s.id = ? AND p.source_kind = 'xtream'`, seriesId);
  // A playlist (M3U) lists its episodes itself: there is nothing to download.
  if (!source) return 0;
  const credentials = await loadCredentials(source.playlist_id);
  if (!credentials || !('username' in credentials)) throw new Error(translate('Identifiants Xtream indisponibles sur cet appareil.', 'Xtream credentials are unavailable on this device.'));
  let externalId = source.external_id;
  if (!externalId) {
    const catalog = await fetchXtreamCatalog(source.endpoint, credentials);
    const matchingSeries = catalog.series.find((item) => xtreamId('series', `${source.playlist_id}:${item.series_id}`) === seriesId);
    if (!matchingSeries) return 0;
    externalId = String(matchingSeries.series_id);
    await database.runAsync('UPDATE series SET external_id = ? WHERE id = ?', externalId, seriesId);
  }
  const episodes = await fetchXtreamSeriesEpisodes(source.endpoint, credentials, externalId);
  // Written at once, never after a classification pass: the episodes are read as listed until the
  // classification started below takes them in (a pass under way starts again to include them).
  await database.withExclusiveTransactionAsync(async (database) => {
    await database.runAsync('DELETE FROM episodes WHERE series_id = ?', seriesId);
    // Multi-row writes: opening a long series no longer costs two native calls per episode.
    await insertRows(database, 'INSERT INTO episodes (id, series_id, season_number, episode_number, name, display_name, sort_name, stream_url, duration_seconds)', episodes, (episode) => {
      const displayName = episodeDisplayName(episode.name, episode.season, episode.episode);
      return [xtreamId('episode', `${seriesId}:${episode.id}`), seriesId, episode.season, episode.episode, episode.name, displayName, naturalSortKey(displayName), `xtream://series/${episode.id}.${episode.extension}`, episode.durationSeconds];
    });
    await insertRows(database, providerPayloadHead, episodes, (episode) =>
      [source.playlist_id, 'episode', xtreamId('episode', `${seriesId}:${episode.id}`), serializeProviderPayload(episode.rawPayload ?? episode)], providerPayloadConflict);
  });
  invalidateCatalogData();
  return episodes.length;
}

export async function removeXtreamCredentials(playlistId: string) {
  xtreamAccessCache.delete(playlistId);
  serverOffsets.delete(playlistId);
  subscriptions.remove(playlistId);
  for (const key of resolvedMediaCache.keys()) if (key.startsWith(`${playlistId}\0`)) resolvedMediaCache.delete(key);
  await deleteCredentials(playlistId);
}

const SUBSCRIPTION_CHECK_MS = 12 * 60 * 60 * 1000;
/**
 * Reads again, twice a day at most, the account of each Xtream source: the end date and screen count
 * stay right between catalog refreshes, which may be days apart. One small request per source.
 */
export async function checkXtreamSubscriptions(now = Date.now()) {
  const database = await getDatabase();
  const sources = await database.getAllAsync<{ id: string }>(`SELECT id FROM playlists WHERE source_kind = 'xtream'`);
  for (const { id } of sources) {
    const known = subscriptions.get(id);
    if (known && now - known.checkedAt < SUBSCRIPTION_CHECK_MS) continue;
    try {
      const { endpoint, credentials } = await loadXtreamAccess(id);
      subscriptions.set(id, await readXtreamAccount(endpoint, credentials));
    } catch { /* offline or provider down: the last answer stays */ }
  }
}

/**
 * Reads the account of a source right after its channels failed, to say why: expired, every screen
 * taken, or provider unreachable. A source without Xtream account (M3U link) is not diagnosed.
 */
export async function diagnoseXtreamAccount(playlistId: string): Promise<{ reachable: boolean; account: SubscriptionStatus | null }> {
  let access: XtreamAccess;
  try { access = await loadXtreamAccess(playlistId); } catch { return { reachable: true, account: null }; }
  try {
    const account = await readXtreamAccount(access.endpoint, access.credentials);
    subscriptions.set(playlistId, account);
    return { reachable: true, account };
  } catch { return { reachable: false, account: null }; }
}
