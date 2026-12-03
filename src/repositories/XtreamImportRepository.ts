import { getDatabase } from '../storage/database';
import { providerPayloadConflict, providerPayloadHead, serializeProviderPayload } from './AggregationRepository';
import { insertRows } from '../storage/preparedStatements';
import { translate } from '../i18n';
import { xtreamId } from '../utils/ids';
import { deduplicateXtreamCatalog, type XtreamCatalog, xtreamArtwork, xtreamRating, xtreamTimestamp } from '../services/xtreamClient';
import { categoryDisplayName, categorySortKey, channelDisplayName, inferChannelMetadata, mediaDisplayName, naturalSortKey } from '../services/channelPresentation';

type DB=Awaited<ReturnType<typeof getDatabase>>;
export async function persistCatalog(database:DB,playlistId: string, name: string, endpoint: string, sourceFingerprint: string, catalog: XtreamCatalog) {
  const cleanCatalog = deduplicateXtreamCatalog(catalog);
  const duplicate = await database.getFirstAsync<{ name: string }>('SELECT name FROM playlists WHERE source_fingerprint = ?', sourceFingerprint);
  if (duplicate) throw new Error(translate(`Cette source existe déjà dans « ${duplicate.name} ».`, `This source already exists in "${duplicate.name}".`));
  const now = new Date().toISOString();
  await database.runAsync(`INSERT INTO playlists (id, name, source_kind, endpoint, source_fingerprint, created_at, updated_at, last_synced_at, channel_count, sync_status) VALUES (?, ?, 'xtream', ?, ?, ?, ?, ?, ?, 'ready')`, playlistId, name, endpoint, sourceFingerprint, now, now, now, cleanCatalog.liveStreams.length);
  const categoryIds = new Map<string, string>();
  const categoryNames = new Map<string, string>();
  const categoryRows: (string | number)[][] = [];
  const addCategories = (items: { category_id: string; category_name: string }[], kind: 'live' | 'movie' | 'series') => {
    items.forEach((item, index) => {
      const id = xtreamId('category', `${playlistId}:${kind}:${item.category_id}`);
      const rawName = item.category_name || 'Sans catégorie';
      categoryIds.set(`${kind}:${item.category_id}`, id); categoryNames.set(`${kind}:${item.category_id}`, rawName);
      categoryRows.push([id, playlistId, rawName, categoryDisplayName(rawName, kind), categorySortKey(rawName, kind), kind, index]);
    });
  };
  addCategories(cleanCatalog.liveCategories, 'live'); addCategories(cleanCatalog.vodCategories, 'movie'); addCategories(cleanCatalog.seriesCategories, 'series');
  await insertRows(database, 'INSERT INTO categories (id, playlist_id, name, display_name, sort_name, kind, position)', categoryRows, row => row);
  // Payloads first, then entities: same order as before, one native call per chunk.
  for (const [kind, items] of [['channel', cleanCatalog.liveStreams], ['movie', cleanCatalog.vodStreams], ['series', cleanCatalog.series]] as const) {
    await insertRows<(typeof items)[number]>(database, providerPayloadHead, items, item => {
      const provider = 'series_id' in item ? item.series_id : item.stream_id;
      const id = xtreamId(kind, kind === 'channel' ? `${playlistId}:live:${provider}` : `${playlistId}:${provider}`);
      return [playlistId, kind, id, serializeProviderPayload((item as unknown as { rawPayload?: unknown }).rawPayload ?? item)];
    }, providerPayloadConflict);
  }
  await insertRows(database, 'INSERT INTO channels (id, playlist_id, category_id, name, display_name, sort_name, stream_url, tvg_id, tvg_name, logo_url, language, country)', cleanCatalog.liveStreams, item => {
    const displayName = channelDisplayName(item.name);
    const metadata = inferChannelMetadata(item.name, categoryNames.get(`live:${item.category_id}`) ?? '');
    return [xtreamId('channel', `${playlistId}:live:${item.stream_id}`), playlistId, categoryIds.get(`live:${item.category_id}`) ?? null, item.name, displayName, naturalSortKey(displayName), `xtream://live/${item.stream_id}.${item.container_extension || 'ts'}`, item.epg_channel_id || null, item.name, item.stream_icon || null, metadata.language, metadata.country];
  });
  await insertRows(database, 'INSERT INTO movies (id, playlist_id, category_id, name, display_name, sort_name, stream_url, poster_url, plot, release_year, external_id, genre, rating, backdrop_url, added_at)', cleanCatalog.vodStreams, item => {
    const displayName = mediaDisplayName(item.name);
    return [xtreamId('movie', `${playlistId}:${item.stream_id}`), playlistId, categoryIds.get(`movie:${item.category_id}`) ?? null, item.name, displayName, naturalSortKey(displayName), `xtream://movie/${item.stream_id}.${item.container_extension || 'mp4'}`, item.stream_icon || null, item.plot || null, Number.parseInt(item.releaseDate?.slice(0, 4) || '', 10) || null, String(item.stream_id), item.genre?.trim() || null, xtreamRating(item.rating), xtreamArtwork(item.backdrop_path), xtreamTimestamp(item.added)];
  });
  await insertRows(database, 'INSERT INTO series (id, playlist_id, category_id, name, display_name, sort_name, poster_url, plot, external_id, genre, rating, backdrop_url, release_year, added_at)', cleanCatalog.series, item => {
    const displayName = mediaDisplayName(item.name);
    return [xtreamId('series', `${playlistId}:${item.series_id}`), playlistId, categoryIds.get(`series:${item.category_id}`) ?? null, item.name, displayName, naturalSortKey(displayName), item.cover || null, item.plot || null, String(item.series_id), item.genre?.trim() || null, xtreamRating(item.rating), xtreamArtwork(item.backdrop_path), Number.parseInt(item.releaseDate?.slice(0, 4) || '', 10) || null, xtreamTimestamp(item.last_modified)];
  });
  return { channels: cleanCatalog.liveStreams.length, movies: cleanCatalog.vodStreams.length, series: cleanCatalog.series.length };
}
export async function storeXtreamCatalog(playlistId:string,name:string,endpoint:string,sourceFingerprint:string,catalog:XtreamCatalog){
  const database=await getDatabase();
  let result:{channels:number;movies:number;series:number}|undefined;
  const write=async(transaction:DB)=>{result=await persistCatalog(transaction,playlistId,name,endpoint,sourceFingerprint,catalog);};
  if(database.withExclusiveTransactionAsync)await database.withExclusiveTransactionAsync(transaction=>write(transaction as DB));
  else await database.withTransactionAsync(()=>write(database));
  return result!;
}
