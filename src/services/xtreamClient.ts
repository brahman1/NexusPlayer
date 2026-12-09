import type { XtreamCredentials } from '../types/domain';
import { serverOffsetMinutes, timeshiftStart } from './catchup';
import { getAppLanguage, localeOf, translate } from '../i18n';
import { HttpTimeoutError, withHttpResponse } from './httpRequest';
import { readResponseTextProgressively } from './progressiveText';
import { pumpCatalogBytes, readCatalogJson } from './streamingCatalogJson';
import { readSubscription, type SubscriptionStatus } from './subscriptionStatus';

export type XtreamLiveCategory = { category_id: string; category_name: string };
export type XtreamVodCategory = XtreamLiveCategory;
export type XtreamSeriesCategory = XtreamLiveCategory;
export type XtreamLiveStream = { stream_id: number; name: string; num?: number | string; category_id?: string; stream_icon?: string; epg_channel_id?: string; container_extension?: string };
export type XtreamVodStream = { stream_id: number; name: string; category_id?: string; stream_icon?: string; plot?: string; releaseDate?: string; container_extension?: string; genre?: string; rating?: string | number; backdrop_path?: string[] | string; added?: string };
export type XtreamSeriesItem = { series_id: number; name: string; category_id?: string; cover?: string; plot?: string; genre?: string; rating?: string | number; backdrop_path?: string[] | string; releaseDate?: string; last_modified?: string };
export type XtreamCatalog = {
  liveCategories: XtreamLiveCategory[];
  liveStreams: XtreamLiveStream[];
  vodCategories: XtreamVodCategory[];
  vodStreams: XtreamVodStream[];
  seriesCategories: XtreamSeriesCategory[];
  series: XtreamSeriesItem[];
};

function uniqueBy<T>(items: T[], key: (item: T) => string) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const value = key(item);
    if (!value || seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

export function deduplicateXtreamCatalog(catalog: XtreamCatalog): XtreamCatalog {
  return {
    liveCategories: uniqueBy(catalog.liveCategories, (item) => String(item.category_id ?? '')),
    liveStreams: uniqueBy(catalog.liveStreams, (item) => String(item.stream_id ?? '')),
    vodCategories: uniqueBy(catalog.vodCategories, (item) => String(item.category_id ?? '')),
    vodStreams: uniqueBy(catalog.vodStreams, (item) => String(item.stream_id ?? '')),
    seriesCategories: uniqueBy(catalog.seriesCategories, (item) => String(item.category_id ?? '')),
    series: uniqueBy(catalog.series, (item) => String(item.series_id ?? '')),
  };
}

export function normalizeXtreamServer(value: string) {
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(translate('Utilisez une adresse de serveur HTTP ou HTTPS.', 'Use an HTTP or HTTPS server address.'));
  url.username = ''; url.password = ''; url.search = ''; url.hash = '';
  return url.toString().replace(/\/$/, '');
}

export function xtreamArtwork(value: string[] | string | undefined) {
  if (Array.isArray(value)) return value.find((item) => typeof item === 'string' && item.trim())?.trim() ?? null;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function xtreamRating(value: string | number | undefined) {
  const rating = Number(value);
  return Number.isFinite(rating) && rating >= 0 && rating <= 10 ? rating : null;
}

export function xtreamTimestamp(value: string | number | undefined) {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  if (!text) return null;
  if (/^\d+$/.test(text)) {
    const date = new Date(Number(text) * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isId = (value: unknown) => typeof value === 'number' ? Number.isSafeInteger(value) && value >= 0 : typeof value === 'string' && /^\d+$/.test(value);
const optionalText = (value: unknown) => typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
export const invalidXtreamCatalog = () => new Error(translate('Le serveur a renvoyé un catalogue Xtream invalide. Réessayez sans supprimer votre source.', 'The server returned an invalid Xtream catalog. Retry without deleting your source.'));
function invalidCatalog(): never {
  throw invalidXtreamCatalog();
}
/** A channel's place in the provider's own list: its `num`, else its place in the list sent. */
export function xtreamProviderOrder(item: { num?: unknown }, index: number) {
  const number = typeof item.num === 'number' || typeof item.num === 'string' && item.num.trim() ? Number(item.num) : Number.NaN;
  return Number.isSafeInteger(number) && number > 0 ? number : index + 1;
}
function readCatalogItems(value: unknown, idKey: 'category_id' | 'stream_id' | 'series_id') {
  if (!Array.isArray(value)) return invalidCatalog();
  return value.map((item: unknown) => {
    if (!isRecord(item) || !isId(item[idKey]) || typeof item[idKey === 'category_id' ? 'category_name' : 'name'] !== 'string') return invalidCatalog();
    if (idKey === 'category_id') return { category_id: String(item.category_id), category_name: item.category_name };
    const result: Record<string, unknown> = { ...item };
    result.rawPayload = item;
    for (const key of ['category_id', 'stream_icon', 'epg_channel_id', 'cover', 'plot', 'releaseDate', 'genre', 'added', 'last_modified']) result[key] = optionalText(item[key]);
    const extension = optionalText(item.container_extension);
    if (extension && !/^[a-z\d]{1,10}$/i.test(extension)) return invalidCatalog();
    result.container_extension = extension;
    return result;
  });
}

// Account, categories and per-title details are small: a server that misses the
// deadline once usually answers the next time. The large lists keep their own deadlines.
async function apiRequest<T>(serverUrl: string, credentials: XtreamCredentials, action?: string, extra: Record<string, string> = {}, readList?: ListReader<T>): Promise<T> {
  try { return await apiAttempt<T>(serverUrl, credentials, action, extra, readList); }
  catch (error) {
    if (!(error instanceof HttpTimeoutError) || isLargeCatalog(action)) throw error;
    return apiAttempt<T>(serverUrl, credentials, action, extra, readList);
  }
}
/** Reads a large list's answer in place of `readCatalogJson`. */
type ListReader<T> = (response: Response, progress: () => void) => Promise<T>;
const isLargeCatalog = (action?: string) => action === 'get_live_streams' || action === 'get_vod_streams' || action === 'get_series';

async function apiAttempt<T>(serverUrl: string, credentials: XtreamCredentials, action?: string, extra: Record<string, string> = {}, readList?: ListReader<T>): Promise<T> {
  const url = new URL(`${normalizeXtreamServer(serverUrl)}/player_api.php`);
  url.searchParams.set('username', credentials.username);
  url.searchParams.set('password', credentials.password);
  if (action) url.searchParams.set('action', action);
  for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
  const largeCatalog=isLargeCatalog(action);
  const label=action==='get_live_streams'?translate('Chaînes','Channels'):action==='get_vod_streams'?translate('Films','Movies'):translate('Séries','Series');
  return withHttpResponse(url.toString(), async (response,progress) => {
    if (!response.ok) throw new Error(translate(`Le serveur Xtream a répondu avec le statut ${response.status}.`, `The Xtream server responded with status ${response.status}.`));
    if(largeCatalog)return readList?await readList(response,progress):await readCatalogJson(response,undefined,progress) as T;
    const maxBytes=25*1024*1024;
    const announced = Number(response.headers.get('content-length') ?? 0);
    if (announced > maxBytes) throw new Error(translate('La réponse de métadonnées Xtream est trop volumineuse.','The Xtream metadata response is too large.'));
    const text = await readResponseTextProgressively(response, maxBytes);
    try { return JSON.parse(text) as T; }
    catch { throw new Error(translate('Réponse Xtream invalide. Le catalogue existant est conservé.', 'Invalid Xtream response. The existing catalog is preserved.')); }
  }, { headers: { Accept: 'application/json' },timeoutMs:largeCatalog?listDeadlines.totalMs:30000,idleTimeoutMs:largeCatalog?listDeadlines.idleMs:undefined,
    timeoutMessage:largeCatalog?translate(`${label} : import interrompu après une minute sans données ou cinq minutes au total. Réessayez.`,`${label}: import stopped after one minute without data or five minutes in total. Retry.`):undefined });
}

/**
 * A large list's deadlines: one minute without a byte (a response that stopped on the way: the server took the
 * request, then went silent), five minutes in all. The native transport has no read timeout of its own.
 */
const listDeadlines = { idleMs: 60_000, totalMs: 300_000 };
export function setXtreamListDeadlinesForTests(idleMs: number, totalMs: number) { Object.assign(listDeadlines, { idleMs, totalMs }); }
/** Tries a stalled list once more, from its first byte: two attempts at most. A list that ran out of time is not tried again. */
const LIST_ATTEMPTS = 2;
async function retryStalledList<T>(attempt: (retry: number) => Promise<T>): Promise<T> {
  for (let retry = 0; ; retry++) {
    try { return await attempt(retry); }
    catch (error) {
      if (!(error instanceof HttpTimeoutError && error.stalled) || retry + 1 >= LIST_ATTEMPTS) throw error;
      console.warn(`xtream: list stalled, read again (${error.message})`);
    }
  }
}

/** The server's offset from UTC in minutes, read from the account answer (0 when it says nothing). */
export async function readXtreamServerOffset(serverUrl: string, credentials: XtreamCredentials) {
  const account = await apiRequest<{ server_info?: unknown } | null>(serverUrl, credentials);
  return serverOffsetMinutes(account?.server_info);
}

/** The provider refused the account; `status` says why, in terms the source card can show. */
export class XtreamAccountError extends Error {
  constructor(readonly status: SubscriptionStatus) {
    super(accountRefusal(status));
    this.name = 'XtreamAccountError';
  }
}
function accountRefusal(status: SubscriptionStatus) {
  if (status.state === 'expired') {
    const date = status.expiresAt === null ? null : new Date(status.expiresAt).toLocaleDateString(localeOf(getAppLanguage()), { day: 'numeric', month: 'long', year: 'numeric' });
    return date ? translate(`Cet abonnement a expiré le ${date}. Renouvelez-le auprès de votre fournisseur.`, `This subscription expired on ${date}. Renew it with your provider.`)
      : translate('Cet abonnement a expiré. Renouvelez-le auprès de votre fournisseur.', 'This subscription has expired. Renew it with your provider.');
  }
  if (status.state === 'suspended') return translate('Cet abonnement est suspendu par le fournisseur. Contactez-le pour le réactiver.', 'This subscription is suspended by the provider. Contact them to reactivate it.');
  return translate('Identifiant ou mot de passe refusé par le fournisseur. Vérifiez-les dans le message de votre revendeur.', 'Username or password refused by the provider. Check them in your reseller’s message.');
}

/** The account answer as it is, expired or not: dates and screen counts, never the credentials. */
export async function readXtreamAccount(serverUrl: string, credentials: XtreamCredentials): Promise<SubscriptionStatus> {
  const account = await apiRequest<{ user_info?: unknown } | null>(serverUrl, credentials);
  return readSubscription(account?.user_info) ?? { state: 'refused', expiresAt: null, maxConnections: null, activeConnections: null, trial: false, checkedAt: Date.now() };
}

/** Reads the account and refuses, with the reason, one that cannot play. */
export async function verifyXtreamAccount(serverUrl: string, credentials: XtreamCredentials): Promise<SubscriptionStatus> {
  const status = await readXtreamAccount(serverUrl, credentials);
  if (status.state !== 'active') throw new XtreamAccountError(status);
  return status;
}

export type XtreamSection = 'live' | 'vod' | 'series';
export type XtreamSectionCatalog<S extends XtreamSection> = S extends 'live' ? { categories: XtreamLiveCategory[]; items: XtreamLiveStream[] }
  : S extends 'vod' ? { categories: XtreamVodCategory[]; items: XtreamVodStream[] } : { categories: XtreamSeriesCategory[]; items: XtreamSeriesItem[] };
const sectionActions = { live: ['get_live_categories', 'get_live_streams', 'stream_id'], vod: ['get_vod_categories', 'get_vod_streams', 'stream_id'], series: ['get_series_categories', 'get_series', 'series_id'] } as const;
/** One section at a time: TVs never hold two large provider bodies simultaneously. */
export async function fetchXtreamSection<S extends XtreamSection>(serverUrl: string, credentials: XtreamCredentials, section: S): Promise<XtreamSectionCatalog<S>> {
  const [categoryAction, itemAction, idKey] = sectionActions[section];
  const categories = readCatalogItems(await apiRequest<unknown[]>(serverUrl, credentials, categoryAction), 'category_id');
  const items = readCatalogItems(await retryStalledList(() => apiRequest<unknown[]>(serverUrl, credentials, itemAction)), idKey);
  return { categories, items } as unknown as XtreamSectionCatalog<S>;
}

/**
 * Where a section's list goes as it downloads (Android: the Rust core), opened once its categories are read.
 * `abandon`: the list stalled and is read again into a new sink; this one, half fed, is dropped.
 */
/** `push` may answer a promise (read by the core off the JavaScript thread); `sliceBytes`: the size of each piece. */
export type XtreamListSink<T> = { push(bytes: Uint8Array): void | Promise<void>; finish(): T; abandon?(): void; sliceBytes?: number };
/** A section downloaded into `open`'s sink rather than parsed here: JavaScript never holds the list. */
export async function streamXtreamSection<T>(serverUrl: string, credentials: XtreamCredentials, section: XtreamSection, open: (categories: unknown) => XtreamListSink<T>): Promise<T> {
  const [categoryAction, itemAction] = sectionActions[section];
  const categories = await apiRequest<unknown>(serverUrl, credentials, categoryAction);
  let sink: XtreamListSink<T> | undefined;
  return retryStalledList((retry) => {
    if (retry) sink?.abandon?.();
    const current = open(categories);
    sink = current;
    return apiRequest<T>(serverUrl, credentials, itemAction, {}, async (response, progress) => {
      // The stalled attempt's last bytes must not reach the next sink, nor a sink already dropped.
      await pumpCatalogBytes(response, (bytes) => { if (sink !== current) throw new Error('Xtream list read again'); return current.push(bytes); }, undefined, progress, undefined, current.sliceBytes);
      return current.finish();
    });
  });
}

/** `onAccount` receives the account answer read before the catalog. */
export async function fetchXtreamCatalog(serverUrl: string, credentials: XtreamCredentials, onAccount?: (status: SubscriptionStatus) => void, liveOnly = false): Promise<XtreamCatalog> {
  // Read first, then handed over: an optional call would skip reading the account when nobody listens.
  const account = await verifyXtreamAccount(serverUrl, credentials);
  onAccount?.(account);
  // Sequential on purpose: avoid downloading and parsing large catalogs simultaneously on TV.
  const live = await fetchXtreamSection(serverUrl, credentials, 'live');
  const none = { categories: [], items: [] };
  const vod = liveOnly ? none : await fetchXtreamSection(serverUrl, credentials, 'vod');
  const series = liveOnly ? none : await fetchXtreamSection(serverUrl, credentials, 'series');
  return { liveCategories: live.categories, liveStreams: live.items, vodCategories: vod.categories, vodStreams: vod.items, seriesCategories: series.categories, series: series.items };
}

export function xtreamMediaUrl(serverUrl: string, credentials: XtreamCredentials, marker: string, offsetMinutes = 0) {
  const replay = marker.match(/^xtream:\/\/timeshift\/(\d+)\/(\d+)\/(\d+)$/);
  if (replay) return `${normalizeXtreamServer(serverUrl)}/timeshift/${encodeURIComponent(credentials.username)}/${encodeURIComponent(credentials.password)}/${replay[3]}/${timeshiftStart(Number(replay[2]), offsetMinutes)}/${replay[1]}.ts`;
  const match = marker.match(/^xtream:\/\/(live|movie|series)\/(\d+)(?:\.([\w-]+))?$/);
  if (!match) return marker;
  const extension = match[3] ? `.${match[3]}` : '';
  return `${normalizeXtreamServer(serverUrl)}/${match[1]}/${encodeURIComponent(credentials.username)}/${encodeURIComponent(credentials.password)}/${match[2]}${extension}`;
}

export type XtreamVodInfo = { genre: string | null; plot: string | null; rating: number | null; year: number | null; backdropUrl: string | null; cast: string | null; director: string | null; durationSeconds: number | null };
/** Length of a movie: `duration_secs`, else `duration` written `01:52:00` or `112 min`. */
function vodDuration(seconds: unknown, written: unknown) {
  const direct = Number(seconds);
  if (Number.isFinite(direct) && direct >= 60 && direct <= 12 * 3600) return Math.round(direct);
  const text = typeof written === 'string' ? written.trim() : '';
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  const value = clock ? Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3] ?? 0) : Number(/^(\d{2,3})\s*min/i.exec(text)?.[1]) * 60;
  return Number.isFinite(value) && value >= 60 && value <= 12 * 3600 ? value : null;
}
/** Details the movie list lacks (genre, plot, cast...), read once per movie. */
export async function fetchXtreamVodInfo(serverUrl: string, credentials: XtreamCredentials, vodId: string): Promise<XtreamVodInfo | null> {
  const payload = await apiRequest<unknown>(serverUrl, credentials, 'get_vod_info', { vod_id: vodId });
  const info = isRecord(payload) && isRecord(payload.info) ? payload.info : null;
  if (!info) return null;
  const text = (value: unknown) => optionalText(value)?.trim() || null;
  const rating = Number(info.rating);
  const year = Number(String(text(info.releasedate) ?? text(info.release_date) ?? text(info.year) ?? '').slice(0, 4));
  const backdrop = Array.isArray(info.backdrop_path) ? info.backdrop_path[0] : info.backdrop_path;
  const backdropUrl = text(backdrop);
  // Names only, a few at most: some providers send a whole credits list.
  const names = (value: unknown) => text(value)?.split(/\s*,\s*/).filter(Boolean).slice(0, 6).join(', ').slice(0, 300) || null;
  return { genre: text(info.genre), plot: text(info.plot) ?? text(info.description), rating: Number.isFinite(rating) && rating > 0 && rating <= 10 ? rating : null,
    year: Number.isInteger(year) && year >= 1800 && year <= 2199 ? year : null, backdropUrl: backdropUrl && /^https?:\/\//i.test(backdropUrl) ? backdropUrl : null,
    cast: names(info.cast) ?? names(info.actors), director: names(info.director), durationSeconds: vodDuration(info.duration_secs, info.duration) };
}

export type XtreamEpisode = { id: string; season: number; episode: number; name: string; extension: string; durationSeconds: number | null; rawPayload?: Record<string, unknown> };
export async function fetchXtreamSeriesEpisodes(serverUrl: string, credentials: XtreamCredentials, seriesId: string): Promise<XtreamEpisode[]> {
  const payload = await apiRequest<{ episodes?: Record<string, { id?: string | number; episode_num?: number; title?: string; container_extension?: string; info?: { duration_secs?: number } }[]> }>(serverUrl, credentials, 'get_series_info', { series_id: seriesId });
  const result: XtreamEpisode[] = [];
  if (isRecord(payload) && Array.isArray(payload.episodes) && payload.episodes.length === 0) return result;
  if (!isRecord(payload) || !isRecord(payload.episodes)) return invalidCatalog();
  const seenIds = new Set<string>();
  for (const [seasonKey, episodes] of Object.entries(payload.episodes)) {
    if (!Array.isArray(episodes)) return invalidCatalog();
    for (const item of episodes ?? []) {
      if (!isRecord(item) || !isId(item.id)) return invalidCatalog();
      const id = String(item.id);
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      const extension = optionalText(item.container_extension) || 'mp4';
      if (!/^[a-z\d]{1,10}$/i.test(extension)) return invalidCatalog();
      const knownInteger = (value: unknown, minimum: number) => { const numeric = Number(value); return value !== undefined && value !== null && Number.isInteger(numeric) && numeric >= minimum ? numeric : -1; };
      const episode = knownInteger(item.episode_num, 1);
      const duration = isRecord(item.info) ? Number(item.info.duration_secs) : 0;
      result.push({ id, season: knownInteger((item as { season?: unknown }).season ?? seasonKey, 0), episode,
        rawPayload: item,
        name: optionalText(item.title)?.trim() || (episode < 0 ? translate('Épisode non numéroté', 'Unnumbered episode') : translate(`Épisode ${episode}`, `Episode ${episode}`)), extension,
        durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : null });
    }
  }
  return result;
}
