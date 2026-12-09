import { getDatabase } from '../storage/database';
import { getAppLanguage } from '../i18n';
import { markedLive, programmeTitle } from '../services/programmeTitle';
import type { Channel, Movie, Series } from '../types/domain';
import { channelDisplayName, inferChannelMetadata, localizedCountryName, localizedLanguageName } from '../services/channelPresentation';
import { categorySearchTerms, parseContentSearchIntent, type ContentThemeId } from '../services/contentTaxonomy';
import { aggregationRepository,legacyCatalogVisibility } from './AggregationRepository';
import { searchProgrammes } from './searchIndex';
import { preferences } from '../storage/preferences';
import { rankSearchResults } from '../services/searchRanking';
import { placeholderPlot } from '../services/homeFeed';
import { isDeadEventName } from '../services/sportEvents';

type ChannelRow = { id: string; playlist_id: string; category_id: string | null; name: string; display_name: string; stream_url: string; tvg_id: string | null; tvg_name: string | null; logo_url: string | null; language: string | null; country: string | null; is_favorite: number; last_watched_at: string | null };
type MovieRow = { id: string; playlist_id: string; category_id: string | null; name: string; display_name: string; stream_url: string; poster_url: string | null; plot: string | null; release_year: number | null; genre: string | null; rating: number | null; backdrop_url: string | null; added_at: string | null; is_favorite: number; cast_names?: string | null; director?: string | null; duration_seconds?: number | null };
type SeriesRow = { id: string; playlist_id: string; category_id: string | null; name: string; display_name: string; poster_url: string | null; plot: string | null; release_year: number | null; genre: string | null; rating: number | null; backdrop_url: string | null; added_at: string | null; is_favorite: number };
export type GuideItem = { channelId: string; channelName: string; logoUrl: string | null; title: string; startsAt: string; endsAt: string };
/**
 * `imageUrl`: poster or channel logo. For a programme, `channelId` is the channel that airs it, when known,
 * and `startsAt` / `endsAt` its times.
 */
export type SearchResult = { id: string; kind: 'channel' | 'programme' | 'movie' | 'series' | 'episode'; title: string; subtitle: string | null; imageUrl?: string | null; channelId?: string | null;
  startsAt?: string; endsAt?: string };

type Lookup = { getAllAsync<T>(sql: string, ...params: string[]): Promise<T[]> };

const airingKey = (result: SearchResult) => `${result.subtitle ?? ''}\u0000${result.startsAt ?? ''}`;

/**
 * One card per programme: a channel with two guides (`tf1.fr`, `TF1.fr`) gives the same airing twice, under
 * two titles (« TF1, rendez-vous sport », « Live: TF1 Rendez-vous Sport »). The title without a mark stays.
 */
function onceEachAiring(results: SearchResult[]) {
  const kept = new Map<string, SearchResult>();
  for (const result of results) {
    if (result.kind !== 'programme' || !result.channelId || !result.startsAt) continue;
    const key = airingKey(result);
    const previous = kept.get(key);
    if (!previous || (markedLive(previous.title) && !markedLive(result.title))) kept.set(key, result);
  }
  return results.filter((result) => result.kind !== 'programme' || !result.channelId || !result.startsAt || kept.get(airingKey(result)) === result)
    .map((result) => result.kind === 'programme' ? { ...result, title: programmeTitle(result.title) } : result);
}

/**
 * Adds the artwork the search screen shows: posters for films and series, logos and the programme on air
 * for channels, and for a programme the channel that airs it (name and logo) instead of the guide's channel id.
 */
export async function withArtwork(db: Lookup, results: SearchResult[], now = new Date().toISOString()): Promise<SearchResult[]> {
  const ids = (kind: SearchResult['kind']) => [...new Set(results.filter((result) => result.kind === kind).map((result) => result.id))];
  const marks = (list: string[]) => list.map(() => '?').join(',');
  const images = async (table: 'movies' | 'series' | 'channels', column: 'poster_url' | 'logo_url', list: string[]) => list.length
    ? new Map((await db.getAllAsync<{ id: string; image: string | null }>(`SELECT id, ${column} AS image FROM ${table} WHERE id IN (${marks(list)})`, ...list)).map((row) => [row.id, row.image]))
    : new Map<string, string | null>();
  const guideIds = [...new Set(results.filter((result) => result.kind === 'programme' && result.subtitle).map((result) => result.subtitle!))];
  const channelIds = ids('channel');
  const [movies, series, channels, airing] = await Promise.all([
    images('movies', 'poster_url', ids('movie')), images('series', 'poster_url', ids('series')),
    // The programme on air, through the (source, guide id, start) index of the guide.
    channelIds.length ? db.getAllAsync<{ id: string; image: string | null; onAir: string | null }>(`SELECT ch.id, ch.logo_url AS image, (SELECT ep.title FROM epg_programmes ep
      WHERE ep.playlist_id=ch.playlist_id AND ep.channel_tvg_id=COALESCE(NULLIF(ch.tvg_id,''),NULLIF(ch.tvg_name,''),ch.name) AND ep.starts_at<=? AND ep.ends_at>?
      ORDER BY ep.starts_at DESC LIMIT 1) AS onAir FROM channels ch WHERE ch.id IN (${marks(channelIds)})`, now, now, ...channelIds).then((rows) => new Map(rows.map((row) => [row.id, row])))
      : Promise.resolve(new Map<string, { id: string; image: string | null; onAir: string | null }>()),
    // Through the (source, guide id) index: by guide id alone SQLite reads every channel, over a second on a TV.
    guideIds.length ? db.getAllAsync<{ tvgId: string; id: string; name: string; logo: string | null }>(`SELECT tvg_id AS tvgId, MIN(id) AS id, name, logo_url AS logo FROM channels
      WHERE playlist_id IN (SELECT id FROM playlists) AND tvg_id IN (${marks(guideIds)}) GROUP BY tvg_id`, ...guideIds) : Promise.resolve([]),
  ]);
  const stations = new Map(airing.map((row) => [row.tvgId, row]));
  return onceEachAiring(results.map((result) => {
    if (result.kind === 'movie') return { ...result, imageUrl: movies.get(result.id) ?? null };
    if (result.kind === 'series') return { ...result, imageUrl: series.get(result.id) ?? null };
    if (result.kind === 'channel') {
      const row = channels.get(result.id);
      // « TF1 · Journal de 20h », after the country of a channel from another package.
      const onAir = row?.onAir ? programmeTitle(row.onAir).trim() : null;
      return { ...result, imageUrl: row?.image ?? null, subtitle: [result.subtitle, onAir].filter(Boolean).join(' · ') || null };
    }
    if (result.kind === 'programme') {
      const station = result.subtitle ? stations.get(result.subtitle) : undefined;
      return station ? { ...result, subtitle: channelDisplayName(station.name), imageUrl: station.logo, channelId: station.id } : result;
    }
    return result;
  }));
}
export type CatalogCategory = { id: string; name: string };

function recommendationOrder(themes: ContentThemeId[], countries: string[]) {
  const themesTerms = [...new Set(themes.flatMap((theme) => categorySearchTerms(theme, null)))].slice(0, 60);
  const regionTerms = countries.flatMap((code) => [localizedCountryName(code, 'fr'), localizedCountryName(code, 'en')]).slice(0, 40);
  const bindings: string[] = [];
  const match = (terms: string[], includeGenre: boolean) => {
    if (!terms.length) return '0';
    return terms.map((term) => {
      bindings.push(`%${term.toUpperCase()}%`);
      const category = "UPPER(COALESCE(c.name, '')) LIKE ?";
      if (!includeGenre) return category;
      bindings.push(`%${term.toUpperCase()}%`);
      return `(${category} OR UPPER(COALESCE(m.genre, '')) LIKE ?)`;
    }).join(' OR ');
  };
  const interest = match(themesTerms, true); const region = match(regionTerms, false);
  return { sql: `(m.is_favorite * 100 + CASE WHEN (${interest}) THEN 35 ELSE 0 END + CASE WHEN (${region}) THEN 5 ELSE 0 END) DESC, COALESCE(m.added_at, '') DESC, m.sort_name COLLATE NOCASE`, bindings };
}

const channel = (row: ChannelRow): Channel => ({ id: row.id, playlistId: row.playlist_id, categoryId: row.category_id, name: row.name, displayName: row.display_name||channelDisplayName(row.name), streamUrl: row.stream_url, tvgId: row.tvg_id, tvgName: row.tvg_name, logoUrl: row.logo_url, language: row.language, country: row.country, quality: inferChannelMetadata(row.name, '', row.language, row.country).quality, isFavorite: row.is_favorite === 1, lastWatchedAt: row.last_watched_at });
const movie = (row: MovieRow): Movie => ({ id: row.id, playlistId: row.playlist_id, categoryId: row.category_id, name: row.display_name || row.name, displayName: row.display_name || row.name, streamUrl: row.stream_url, posterUrl: row.poster_url, plot: row.plot, releaseYear: row.release_year, genre: row.genre, rating: row.rating, backdropUrl: row.backdrop_url, addedAt: row.added_at, isFavorite: row.is_favorite === 1,
  cast: row.cast_names ?? null, director: row.director ?? null, durationSeconds: row.duration_seconds ?? null });
const series = (row: SeriesRow): Series => ({ id: row.id, playlistId: row.playlist_id, categoryId: row.category_id, name: row.display_name || row.name, displayName: row.display_name || row.name, posterUrl: row.poster_url, plot: row.plot, releaseYear: row.release_year, genre: row.genre, rating: row.rating, backdropUrl: row.backdrop_url, addedAt: row.added_at, isFavorite: row.is_favorite === 1 });
async function legacyList<T>(table:'channels'|'movies'|'series',kind:'channel'|'movie'|'series',order:string,limit:number,condition='1=1'){
  const db=await getDatabase();return db.getAllAsync<T>(`SELECT m.* FROM ${table} m WHERE (${condition}) AND ${legacyCatalogVisibility('m',kind)} ORDER BY ${order} LIMIT ?`,limit);
}

/** The first channel of each name, case and spaces aside. */
export function onePerName<T extends { name: string }>(channels: T[]) {
  const seen = new Set<string>();
  return channels.filter((item) => { const key = item.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; });
}

export class DiscoveryRepository {
  async recentChannels(limit = 12) { if(await aggregationRepository.ready())return(await aggregationRepository.channelRows<ChannelRow>({recent:true},limit)).map(channel);return(await legacyList<ChannelRow>('channels','channel','m.last_watched_at DESC',limit,'m.last_watched_at IS NOT NULL')).map(channel); }
  /**
   * A favorite marks every stream of its channel (sources, qualities): the list names each channel once,
   * by its name, where it showed « beIN Sports 1 » twice.
   */
  async favoriteChannels(limit = 24) {
    const rows = await aggregationRepository.ready()
      ? await aggregationRepository.channelRows<ChannelRow>({ favorites: true }, limit * 2)
      : await legacyList<ChannelRow>('channels', 'channel', 'm.sort_name COLLATE NOCASE', limit * 2, 'm.is_favorite=1');
    return onePerName(rows.map(channel)).slice(0, limit);
  }
  async liveNow(limit = 16) { if(await aggregationRepository.ready())return(await aggregationRepository.channelRows<ChannelRow>({},limit)).map(channel);return(await legacyList<ChannelRow>('channels','channel',"COALESCE(m.last_watched_at,'') DESC,m.sort_name COLLATE NOCASE",limit)).map(channel); }
  /**
   * Channels in the viewer's languages or countries straight from the imported table, otherwise in the
   * provider's order: what the home screen shows right after a first import, while the channels are
   * still being grouped and ranked (that takes several seconds on a TV with a large catalog).
   */
  async channelsInProviderOrder(countries: string[], languages: string[], limit = 16) {
    const db = await getDatabase();
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (countries.length) { clauses.push(`ch.country IN (${countries.map(() => '?').join(', ')})`); params.push(...countries); }
    if (languages.length) { clauses.push(`ch.language IN (${languages.map(() => '?').join(', ')})`); params.push(...languages); }
    if (!clauses.length) return [];
    // The chosen countries first: a language alone also matches channels from abroad. Then channels with
    // a guide id: broadcast channels have one, one-off event feeds seldom do.
    const countryFirst = countries.length ? `(ch.country IN (${countries.map(() => '?').join(', ')})) DESC, ` : '';
    return (await db.getAllAsync<ChannelRow>(`SELECT ch.* FROM channels ch JOIN playlists p ON p.id = ch.playlist_id AND p.sync_status <> 'deleting' WHERE (${clauses.join(' OR ')}) AND ${legacyCatalogVisibility('ch', 'channel')} ORDER BY ${countryFirst}(COALESCE(ch.tvg_id, '') <> '') DESC, ch.rowid LIMIT ?`, ...params, ...countries, limit)).map(channel);
  }
  async personalizedChannels(countries: string[], languages: string[], themes: ContentThemeId[], limit = 16) {
    if(await aggregationRepository.ready())return(await aggregationRepository.channelRows<ChannelRow>({countries,languages,themes},limit)).map(channel);
    const db = await getDatabase();
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (countries.length) { clauses.push(`ch.country IN (${countries.map(() => '?').join(', ')})`); params.push(...countries); }
    if (languages.length) { clauses.push(`ch.language IN (${languages.map(() => '?').join(', ')})`); params.push(...languages); }
    const terms = themes.flatMap((theme) => categorySearchTerms(theme, null));
    if (terms.length) {
      clauses.push(`ch.category_id IN (SELECT id FROM categories WHERE ${terms.map(() => `(UPPER(name) LIKE ? OR UPPER(display_name) LIKE ?)`).join(' OR ')})`);
      terms.forEach((term) => params.push(`%${term}%`, `%${term}%`));
    }
    if (!clauses.length) return this.liveNow(limit);
    return (await db.getAllAsync<ChannelRow>(`SELECT ch.* FROM channels ch WHERE (${clauses.map((clause) => `(${clause})`).join(' OR ')}) AND ${legacyCatalogVisibility('ch','channel')} ORDER BY ch.is_favorite DESC, COALESCE(ch.last_watched_at, '') DESC, ch.sort_name COLLATE NOCASE LIMIT ?`, ...params, limit)).map(channel);
  }
  async movies(limit = 100) { if (await aggregationRepository.ready()) return (await aggregationRepository.mediaRows<MovieRow>('movie', {}, limit)).map(movie);return(await legacyList<MovieRow>('movies','movie','m.sort_name COLLATE NOCASE',limit)).map(movie); }
  async series(limit = 100) { if (await aggregationRepository.ready()) return (await aggregationRepository.mediaRows<SeriesRow>('series', {}, limit)).map(series);return(await legacyList<SeriesRow>('series','series','m.sort_name COLLATE NOCASE',limit)).map(series); }
  async recentMovies(limit = 24) { if(await aggregationRepository.ready())return(await aggregationRepository.mediaRows<MovieRow>('movie',{recent:true},limit)).map(movie);return(await legacyList<MovieRow>('movies','movie',"COALESCE(m.added_at,'') DESC,m.rowid DESC",limit)).map(movie); }
  async recentSeries(limit = 24) { if(await aggregationRepository.ready())return(await aggregationRepository.mediaRows<SeriesRow>('series',{recent:true},limit)).map(series);return(await legacyList<SeriesRow>('series','series',"COALESCE(m.added_at,'') DESC,m.rowid DESC",limit)).map(series); }
  /**
   * Latest titles, those with a copy in `language` first (that copy opens). The language is checked
   * on the latest identities only: filtering the whole catalog by it reads every source.
   */
  async featured(kind: 'movie' | 'series', language: string, limit = 18): Promise<(Movie | Series)[]> {
    if (!(await aggregationRepository.ready())) return kind === 'movie' ? this.recentMovies(limit) : this.recentSeries(limit);
    const latest = (await aggregationRepository.catalogPage(kind, { recent: true }, 0, limit * 5, false)).items;
    if (!latest.length) return [];
    const db = await getDatabase();
    const ids = latest.map((item) => item.canonicalId);
    const spoken = new Set((await db.getAllAsync<{ id: string }>(`SELECT DISTINCT canonical_id AS id FROM aggregation_sources
      WHERE canonical_id IN (${ids.map(() => '?').join(',')}) AND available=1 AND language=?`, ...ids, language)).map((row) => row.id));
    const chosen = [...ids.filter((id) => spoken.has(id)), ...ids.filter((id) => !spoken.has(id))].slice(0, limit * 2);
    // Announced titles (plot « TBA ») are not put forward: the next ones take their place.
    const rows = (await aggregationRepository.mediaRows<MovieRow>(kind, { canonicalIds: chosen }, limit * 2)).filter((row) => !placeholderPlot(row.plot));
    return rows.slice(0, limit).map((row) => kind === 'movie' ? movie(row) : series(row as SeriesRow));
  }
  async recommendedMovies(themes: ContentThemeId[], countries: string[], limit = 18) {
    if (await aggregationRepository.ready()) return (await aggregationRepository.mediaRows<MovieRow>('movie', {preferredThemes:themes,preferredCountries:countries}, limit)).map(movie);
    const db = await getDatabase(); const order = recommendationOrder(themes, countries);
    return (await db.getAllAsync<MovieRow>(`SELECT m.* FROM movies m LEFT JOIN categories c ON c.id = m.category_id WHERE ${legacyCatalogVisibility('m','movie')} ORDER BY ${order.sql} LIMIT ?`, ...order.bindings, limit)).map(movie);
  }
  async recommendedSeries(themes: ContentThemeId[], countries: string[], limit = 18) {
    if (await aggregationRepository.ready()) return (await aggregationRepository.mediaRows<SeriesRow>('series', {preferredThemes:themes,preferredCountries:countries}, limit)).map(series);
    const db = await getDatabase(); const order = recommendationOrder(themes, countries);
    return (await db.getAllAsync<SeriesRow>(`SELECT m.* FROM series m LEFT JOIN categories c ON c.id = m.category_id WHERE ${legacyCatalogVisibility('m','series')} ORDER BY ${order.sql} LIMIT ?`, ...order.bindings, limit)).map(series);
  }
  /** Movies or series in the order of local suggestions (identity ids), only those still playable. */
  async rankedMovies(ids: string[], limit = 18) { return ids.length ? (await aggregationRepository.mediaRows<MovieRow>('movie', { canonicalIds: ids }, limit)).map(movie) : []; }
  /** Movies of these identities, by identity id: a movie carries the id of one of its sources, not its identity's. */
  async moviesByIdentity(ids: string[]) {
    const rows = ids.length ? await aggregationRepository.mediaRows<MovieRow & { canonical_id: string }>('movie', { canonicalIds: ids }, ids.length) : [];
    return new Map(rows.map((row) => [row.canonical_id, movie(row)]));
  }
  async rankedSeries(ids: string[], limit = 18) { return ids.length ? (await aggregationRepository.mediaRows<SeriesRow>('series', { canonicalIds: ids }, limit)).map(series) : []; }
  async catalogCategories(kind: 'movie' | 'series', limit = 12): Promise<CatalogCategory[]> {
    const db = await getDatabase();
    const table = kind === 'movie' ? 'movies' : 'series';
    return db.getAllAsync<CatalogCategory>(`SELECT c.id, COALESCE(NULLIF(c.display_name, ''), c.name) AS name FROM categories c WHERE c.kind = ? AND EXISTS (SELECT 1 FROM ${table} media WHERE media.category_id = c.id) ORDER BY c.position, c.sort_name COLLATE NOCASE LIMIT ?`, kind, limit);
  }
  async favoriteMovies(limit = 100) { if (await aggregationRepository.ready()) return (await aggregationRepository.mediaRows<MovieRow>('movie', { favorites: true }, limit)).map(movie);return(await legacyList<MovieRow>('movies','movie','m.sort_name COLLATE NOCASE',limit,'m.is_favorite=1')).map(movie); }
  async favoriteSeries(limit = 100) { if (await aggregationRepository.ready()) return (await aggregationRepository.mediaRows<SeriesRow>('series', { favorites: true }, limit)).map(series);return(await legacyList<SeriesRow>('series','series','m.sort_name COLLATE NOCASE',limit,'m.is_favorite=1')).map(series); }
  async movieById(id: string) { const db = await getDatabase(); const row = await db.getFirstAsync<MovieRow>('SELECT * FROM movies WHERE id = ?', id); if (!row) return null; const canonical = await aggregationRepository.presentation('movie', id); return { ...movie(row), ...(canonical ? { name: canonical.title, displayName: canonical.title, releaseYear: canonical.year, isFavorite: Boolean(canonical.isFavorite) } : {}) }; }
  async seriesById(id: string) { const db = await getDatabase(); const row = await db.getFirstAsync<SeriesRow>('SELECT * FROM series WHERE id = ?', id); if (!row) return null; const canonical = await aggregationRepository.presentation('series', id); return { ...series(row), ...(canonical ? { name: canonical.title, displayName: canonical.title, releaseYear: canonical.year, isFavorite: Boolean(canonical.isFavorite) } : {}) }; }
  async episodes(seriesId: string) { if (await aggregationRepository.ready()) return aggregationRepository.episodes(seriesId); const db = await getDatabase(); return db.getAllAsync<{ id: string; season_number: number; episode_number: number; name: string; duration_seconds: number | null }>(`SELECT id, season_number, episode_number, COALESCE(NULLIF(display_name, ''), name) AS name, duration_seconds FROM episodes WHERE series_id = ? ORDER BY season_number<0,season_number,episode_number<0,episode_number`, seriesId); }
  async episodeById(id: string) { const db = await getDatabase(); return db.getFirstAsync<{ id: string; name: string; stream_url: string; playlist_id: string; series_id: string; series_key: string; series_name: string; series_raw_name: string; series_poster: string | null; season_number: number; episode_number: number }>(`SELECT ep.id, ep.series_id, COALESCE((SELECT canonical_id FROM aggregation_sources WHERE legacy_kind = 'series' AND legacy_id = ep.series_id LIMIT 1), ep.series_id) AS series_key, COALESCE(NULLIF(ep.display_name, ''), ep.name) AS name, ep.stream_url, ep.season_number, ep.episode_number, COALESCE((SELECT c.title FROM aggregation_sources a JOIN canonical_contents c ON c.id = a.canonical_id WHERE a.legacy_kind = 'series' AND a.legacy_id = ep.series_id LIMIT 1), NULLIF(s.display_name, ''), s.name) AS series_name, s.name AS series_raw_name, s.poster_url AS series_poster, s.playlist_id FROM episodes ep JOIN series s ON s.id = ep.series_id WHERE ep.id = ?`, id); }
  async nextEpisode(id: string) { if (await aggregationRepository.ready()) return aggregationRepository.nextEpisode(id); const db = await getDatabase(); return db.getFirstAsync<{ id: string; name: string }>(`SELECT candidate.id, COALESCE(NULLIF(candidate.display_name, ''), candidate.name) AS name FROM episodes current JOIN episodes candidate ON candidate.series_id = current.series_id WHERE current.id = ? AND current.season_number>=0 AND current.episode_number>0 AND candidate.season_number>=0 AND candidate.episode_number>0 AND (candidate.season_number > current.season_number OR (candidate.season_number = current.season_number AND candidate.episode_number > current.episode_number)) ORDER BY candidate.season_number, candidate.episode_number LIMIT 1`, id); }
  async setMediaFavorite(kind: 'movie' | 'series', id: string, favorite: boolean) { const db = await getDatabase(); await db.runAsync(`UPDATE ${kind === 'movie' ? 'movies' : 'series'} SET is_favorite = ? WHERE id = ?`, favorite ? 1 : 0, id); await aggregationRepository.favorite(kind, id, favorite); }
  async guideNow(limit = 100) {
    const db = await getDatabase(); const now = new Date().toISOString();
    const rows = await db.getAllAsync<GuideItem>(`SELECT ch.id AS channelId, ch.name AS channelName, ch.logo_url AS logoUrl, ep.title, ep.starts_at AS startsAt, ep.ends_at AS endsAt FROM epg_programmes ep JOIN channels ch ON ch.playlist_id = ep.playlist_id AND ep.channel_tvg_id=COALESCE(NULLIF(ch.tvg_id,''),NULLIF(ch.tvg_name,''),ch.name) WHERE ep.starts_at <= ? AND ep.ends_at > ? ORDER BY ch.sort_name COLLATE NOCASE LIMIT ?`, now, now, limit);
    return rows.map((row) => ({ ...row, title: programmeTitle(row.title), channelName: channelDisplayName(row.channelName) }));
  }
  async search(query: string): Promise<SearchResult[]> {
    const results = await this.searchRaw(query);
    return withArtwork(await getDatabase(), results).catch(() => results);
  }
  /** Results in the order shown (`rankSearchResults`). */
  private async searchRaw(query: string): Promise<SearchResult[]> {
    const viewer = { languages: preferences.getPreferredLanguages(), countries: preferences.getPreferredCountries() };
    if (await aggregationRepository.ready()) {
      const db = await getDatabase();
      const [contents, programmes] = await Promise.all([aggregationRepository.search(query, viewer), searchProgrammes(db, query)]);
      const countries = new Set(viewer.countries.map((code) => code.toUpperCase()));
      return rankSearchResults(query, [
        ...contents.map(({ id, kind, title, subtitle, country, canonical, parent, copies, preferred, favorite, watched, intentOnly }) => ({
          id, kind, title,
          // A channel of another country's package says which: one card stands for each channel name.
          subtitle: kind === 'channel' && country && countries.size && !countries.has(country.toUpperCase()) ? localizedCountryName(country.toUpperCase(), getAppLanguage()) : subtitle,
          signals: { canonical, parent, copies, preferred: Boolean(preferred), favorite: Boolean(favorite), watched: Boolean(watched), intentOnly },
        })),
        ...programmes.map((programme) => ({ ...programme, kind: 'programme' as const })),
      ]);
    }
    const intent = parseContentSearchIntent(query);
    const escaped = intent.text.replace(/[\\%_]/g, '\\$&');
    const categoryTerms = categorySearchTerms(intent.theme, intent.topic);
    if (intent.country) categoryTerms.push(localizedCountryName(intent.country, 'fr').toUpperCase(), localizedCountryName(intent.country, 'en').toUpperCase());
    if (intent.language) categoryTerms.push(localizedLanguageName(intent.language, 'fr').toUpperCase(), localizedLanguageName(intent.language, 'en').toUpperCase());
    const buildWhere = (alias: string, locale: boolean, media = false) => {
      const clauses: string[] = [];
      const params: string[] = [];
      if (escaped) { clauses.push(`(${alias}.name LIKE ? ESCAPE '\\' OR ${alias}.display_name LIKE ? ESCAPE '\\'${media ? ` OR COALESCE(${alias}.genre, '') LIKE ? ESCAPE '\\'` : ''})`); params.push(`%${escaped}%`, `%${escaped}%`); if (media) params.push(`%${escaped}%`); }
      if (categoryTerms.length) {
        clauses.push(`(${alias}.category_id IN (SELECT id FROM categories WHERE ${categoryTerms.map(() => `(UPPER(name) LIKE ? OR UPPER(display_name) LIKE ?)`).join(' OR ')})${media ? ` OR ${categoryTerms.map(() => `UPPER(COALESCE(${alias}.genre, '')) LIKE ?`).join(' OR ')}` : ''})`);
        categoryTerms.forEach((term) => params.push(`%${term}%`, `%${term}%`));
        if (media) categoryTerms.forEach((term) => params.push(`%${term}%`));
      }
      if (locale && intent.country) { clauses.push(`${alias}.country = ?`); params.push(intent.country); }
      if (locale && intent.language) { clauses.push(`${alias}.language = ?`); params.push(intent.language); }
      if (intent.quality) {
        const patterns = intent.quality === '4k' ? ['%4K%', '%UHD%', '%2160%'] : intent.quality === 'fhd' ? ['%FHD%', '%1080%'] : intent.quality === 'hd' ? ['% HD%', 'HD %', '%720%'] : ['% SD%', 'SD %', '%480%'];
        clauses.push(`(${patterns.map(() => `UPPER(${alias}.name) LIKE ?`).join(' OR ')})`); params.push(...patterns);
      }
      return { sql: clauses.length ? clauses.join(' AND ') : '1 = 0', params };
    };
    const channelWhere = buildWhere('ch', true);
    const movieWhere = buildWhere('m', false, true);
    const seriesWhere = buildWhere('s', false, true);
    const db = await getDatabase();
    const [channels, programmes, movies, series] = await Promise.all([
      db.getAllAsync<{ id: string; title: string }>(`SELECT ch.id, ch.name AS title FROM channels ch WHERE ${channelWhere.sql} ORDER BY ch.sort_name COLLATE NOCASE LIMIT 20`, ...channelWhere.params),
      escaped ? searchProgrammes(db, intent.text) : Promise.resolve([]),
      db.getAllAsync<{ id: string; title: string; subtitle: string | null }>(`SELECT m.id, COALESCE(NULLIF(m.display_name, ''), m.name) AS title, m.plot AS subtitle FROM movies m WHERE ${movieWhere.sql} ORDER BY m.sort_name COLLATE NOCASE LIMIT 20`, ...movieWhere.params),
      db.getAllAsync<{ id: string; title: string; subtitle: string | null }>(`SELECT s.id, COALESCE(NULLIF(s.display_name, ''), s.name) AS title, s.plot AS subtitle FROM series s WHERE ${seriesWhere.sql} ORDER BY s.sort_name COLLATE NOCASE LIMIT 20`, ...seriesWhere.params),
    ]);
    // Event channels empty or over are not offered; their raw name says so (the display name drops the time).
    const now = Date.now();
    return rankSearchResults(query, [...channels.filter((x) => !isDeadEventName(x.title, now)).map((x) => ({ ...x, title: channelDisplayName(x.title), subtitle: null, kind: 'channel' as const })), ...programmes.map((x) => ({ ...x, kind: 'programme' as const })), ...movies.map((x) => ({ ...x, kind: 'movie' as const })), ...series.map((x) => ({ ...x, kind: 'series' as const }))]);
  }
}
