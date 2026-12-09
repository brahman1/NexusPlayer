import { getDatabase, openBatchWriter } from '../storage/database';
import { waitingDatabaseWrites } from '../storage/databaseWrites';
import { contentHash } from '../utils/ids';
import { normalizeOffThread } from '../aggregation/worker';
import { aggregationRules } from '../aggregation/rules';
import { decideMatch } from '../aggregation/matching';
import { processBatch } from '../aggregation/pipeline';
import { CHANNEL_DIRECTORY_VERSION, channelDirectoryEntries, lookupChannel, correctionKey } from '../services/channelDirectory';
import type { CanonicalContent, MatchDecision, NormalizedContent, RawContent, UserOverride } from '../aggregation/models';
import { invalidateCatalogData } from '../services/catalogInvalidation';
import { backgroundTurn, foregroundWork } from '../services/foregroundWork';
import { catalogOrganizing } from '../services/catalogOrganizing';
import { catalogParental } from '../storage/catalogParental';
import { enrichMetadata, metadataRequestCount } from '../storage/metadataAccess';
import type { EnrichmentResult } from '../aggregation/enrichment';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';
import type { CatalogOverview } from './CatalogRepository';
import { parseContentSearchIntent } from '../services/contentTaxonomy';
import { perfMark } from '../services/perfMarkers';
import { ensureCatalogIndexes, JOINED_TITLE_INDEX } from '../storage/catalogIndexes';
import { NORMALIZE_PAYLOAD_FIELDS } from '../aggregation/normalize';
import { getAppLanguage, translate, localize, type AppLanguage } from '../i18n';
import { episodeLine } from '../services/episodeNames';
import { preferences } from '../storage/preferences';
import { buildProgrammeIndex, buildSearchIndex, facetTerm, joinedTitleKey, markSearchIndexStale, prefixRange, refreshSearchTerms, requiredSearchWords, SEARCH_FACETS, searchIndexReady, termRanges, titleKey } from './searchIndex';

type DB = Awaited<ReturnType<typeof getDatabase>>;
const STALE_REBUILD_DELAY_MS = 1500;
/** Titles up to which a category is read from its own titles rather than down the whole catalog. */
const SMALL_CATEGORY = 1000;
type CanonicalCard = { id: string; canonicalId: string; name: string; posterUrl: string | null; backdropUrl: string | null; year: number | null; plot: string | null; genre: string | null; rating: number | null; sourceCount: number; available: number; identificationStatus: string };
/** Catalog rows being built, one build per screen and language at a time. */
const overviewBuilds = new Map<string, Promise<CatalogOverview>>();
const overviewListeners = new Set<() => void>();
/** The rows of a screen were shown from an older snapshot and are now built again. */
export function subscribeOverviewRebuilt(listener: () => void) {
  overviewListeners.add(listener);
  return () => void overviewListeners.delete(listener);
}
/** Order of a catalog page: A to Z (default), latest releases, best rated, latest added by the provider. */
export type CatalogSort = 'title' | 'recent' | 'rating' | 'added';
/** Ratings of 9.5 and more are almost always a handful of votes, not a masterpiece. */
const MAX_PLAUSIBLE_RATING = 9.5;
/** Candidates of the suggestions ranked by declared tastes: the latest titles of the preferred themes. */
const POOL_SIZE = 200;
const DAY_MS = 86_400_000;
type Row = { id: string; playlist_id: string; name: string; kind: RawContent['legacyKind']; category: string; source_kind: string;
  url: string | null; provider_id: string | null; language: string | null; country: string | null; year: number | null;
  genre: string | null; season: number | null; episode: number | null; parent_id: string | null; parent_name: string | null;
  duration: number | null; tvg_id: string | null; payload: string | null; page_key: string; is_favorite: number };
/**
 * True when a source needs no new pass: same rules, same raw JSON, same correction, and for a channel the same
 * channel directory. The directory only names channels: a new one leaves films, series and episodes as they
 * were (counting it for them made a pass over 207,000 of them, twelve minutes on a TV). The input is compared
 * by its hash (`raw_hash`): the JSON itself is no longer stored.
 */
export function sameSource(stored: { fingerprint: string; raw_hash: number | null }, kind: string, rawHash: number, correction: string, rules: unknown, directory: number) {
  const versions = `${JSON.stringify(rules)},${JSON.stringify(directory)}`;
  const otherDirectory = new RegExp(`^\\[${JSON.stringify(rules).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')},\\d+,`);
  const fingerprint = kind === 'channel' ? stored.fingerprint : stored.fingerprint.replace(otherDirectory, `[${versions},`);
  return fingerprint === `[${versions},${correction}]` && stored.raw_hash === rawHash;
}

export type AggregationMetrics = { processed: number; unchanged: number; created: number; merged: number; proposed: number; unresolved: number;
  externalRequests: number; elapsedMs: number; stages: Record<string, number>; complete: boolean };
const emptyMetrics = (): AggregationMetrics => ({ processed: 0, unchanged: 0, created: 0, merged: 0, proposed: 0, unresolved: 0, externalRequests: 0, elapsedMs: 0, stages: {}, complete: false });
type EpisodeRow = { id: string; season_number: number; episode_number: number; name: string; duration_seconds: number | null };
let pending: Promise<AggregationMetrics> | null = null;
// Asked again during a pass: a change it may have missed (it gave up after three restarts) is taken in after it.
let again = false;
let indexing: Promise<void> | null = null;
let lastMetrics = emptyMetrics();
let lastRevision = '';
let lastProgressAt=0;
// Rows per transaction: fixed per-batch costs (worker hop, lookups, yield) dominate on devices, and each
// commit writes every index page its rows touched (2,600 pages for 512 titles of a first import, 3,800 for
// 1,024): larger batches touch the same pages for more rows.
const AGGREGATION_BATCH = 1024;
/**
 * With the core, a transaction goes on with the following pages while it has run less than this long (at
 * most AGGREGATION_TRANSACTION_PAGES pages) and no other write waits. Each commit writes every page it
 * touched once: the hash-keyed indexes (sources by identity, titles, genres) are touched again by every
 * page, so three pages a transaction write 29 % fewer pages than one (vraie source, PC).
 */
const AGGREGATION_TRANSACTION_MS = 1500;
const AGGREGATION_TRANSACTION_PAGES = 8;
/**
 * A pass expected to bring at least this many new titles, and at least a quarter as many as already indexed,
 * leaves the word index to one rebuild at its end instead of updating it batch by batch: on a
 * 207,000-title source, 80 s of a 164 s pass against 13 s (PC). Searches keep reading the former index
 * meanwhile (the former scan when it is empty).
 */
const SEARCH_REBUILD_AFTER = 20_000;
// Between batches: lets callbacks run and waits while a screen builds what it shows (Live catalog).
const pause = backgroundTurn;
/** Search checks visibility on this many first candidates (title order) before checking them all. */
const SEARCH_PREFILTER = 400;
const SEARCH_KEPT = 200;
/** The viewer's languages and countries: their identities come first among equals. */
export type SearchViewer = { languages: readonly string[]; countries: readonly string[] };
const NO_SEARCH_VIEWER: SearchViewer = { languages: [], countries: [] };
/** An identity a search found, with what ranks it: `id` is its preferred available source's catalog id. */
export type SearchCandidate = { id: string; canonical: string; parent: string | null; kind: 'channel' | 'movie' | 'series' | 'episode'; title: string;
  subtitle: string | null; country: string | null; copies: number; preferred: number; favorite: number; watched: number; intentOnly?: boolean };
let joinedTitles = false;
/**
 * Identities the viewer marked as favorite or watched (directly, or through one of their sources). They
 * are few: read once per search from the small tables, instead of opening every source of every
 * candidate, which costs hundreds of scattered reads on a TV's storage.
 */
async function viewerMarks(db: DB) {
  const ids = async (sql: string) => new Set((await db.getAllAsync<{ id: string }>(sql)).map(row => row.id));
  const [favorites, watched] = await Promise.all([
    ids(`SELECT canonical_id AS id FROM canonical_user_state WHERE is_favorite=1
      UNION SELECT a.canonical_id FROM channels ch CROSS JOIN aggregation_sources a ON a.legacy_kind='channel' AND a.legacy_id=ch.id WHERE ch.is_favorite=1
      UNION SELECT a.canonical_id FROM movies mv CROSS JOIN aggregation_sources a ON a.legacy_kind='movie' AND a.legacy_id=mv.id WHERE mv.is_favorite=1
      UNION SELECT a.canonical_id FROM series se CROSS JOIN aggregation_sources a ON a.legacy_kind='series' AND a.legacy_id=se.id WHERE se.is_favorite=1`),
    ids(`SELECT canonical_id AS id FROM canonical_user_state WHERE progress_updated_at IS NOT NULL
      UNION SELECT a.canonical_id FROM watch_history h CROSS JOIN aggregation_sources a ON a.legacy_kind IN('channel','movie','series','episode') AND a.legacy_id=h.media_id
      UNION SELECT a.canonical_id FROM watch_history h CROSS JOIN episodes e ON e.id=h.media_id CROSS JOIN aggregation_sources a ON a.legacy_kind='series' AND a.legacy_id=e.series_id`),
  ]);
  return { favorites, watched };
}
/** The index of titles without spaces is built in the background (`ensureCatalogIndexes`): without it, that reading would scan every title. */
async function joinedTitleIndexReady(db: DB) {
  if (!joinedTitles) joinedTitles = Boolean(await db.getFirstAsync<{ found: number }>("SELECT 1 AS found FROM sqlite_master WHERE type='index' AND name=?", JOINED_TITLE_INDEX).catch(() => null));
  if (!joinedTitles) void ensureCatalogIndexes().catch(() => undefined);
  return joinedTitles;
}
const tmdbGenreIds:Record<number,string>={28:'action',12:'adventure',16:'animation',35:'comedy',80:'crime',99:'documentary',18:'drama',10751:'family',14:'fantasy',36:'history',27:'horror',10402:'music',9648:'thriller',10749:'romance',878:'scifi',53:'thriller',10752:'war',10759:'action',10762:'kids',10765:'scifi',10768:'war'};
async function assignVerifiedGenres(db:DB,id:string,genres:unknown){
  if(Array.isArray(genres))for(const genre of genres)if(genre&&typeof genre==='object'&&'id'in genre){const category=tmdbGenreIds[Number(genre.id)];if(category)await db.runAsync("INSERT OR IGNORE INTO canonical_assignments VALUES(?,?,'tmdb',100)",id,category);}
}

/**
 * A copy in the app language goes first among equals. Xtream episodes carry no language of their own:
 * theirs is their series' (« FR | La casa de papel »). The language is a fixed code, never the viewer's text.
 */
const inAppLanguage = (alias: string) => `COALESCE(${alias}.language,(SELECT series_copy.language FROM episodes copy_episode JOIN aggregation_sources series_copy ON series_copy.legacy_kind='series' AND series_copy.legacy_id=copy_episode.series_id WHERE ${alias}.legacy_kind='episode' AND copy_episode.id=${alias}.legacy_id LIMIT 1)) IS '${getAppLanguage() === 'en' ? 'en' : 'fr'}'`;
/** The copy the viewer already played goes first: « Reprendre » goes on where they were. */
const watchedCopy = (alias: string) => `EXISTS(SELECT 1 FROM watch_progress watched WHERE watched.media_id=${alias}.legacy_id AND watched.media_kind=${alias}.legacy_kind)`;
/** An episode of the series shown (or played) goes first: the version chosen is the one played. */
const ofSeries = (alias: string) => `(SELECT own.series_id FROM episodes own WHERE own.id=${alias}.legacy_id)`;

// JSON tuples are collision-free keys; no 32-bit title hash becomes a real identity.
export const aggregationSourceId = (playlist: string, kind: string, id: string) => JSON.stringify([playlist, kind, id]);
export function legacyCatalogVisibility(alias:string,kind:'movie'|'series'|'channel'){
  if(catalogParental.allowed())return'1=1';
  let folder='category.name';
  for(const separator of ['#','|',':','/','_','-','[',']'])folder=`REPLACE(${folder},'${separator}',' ')`;
  const label=`(' '||UPPER(${folder})||' ')`;
  return `NOT EXISTS(SELECT 1 FROM categories category WHERE category.id=${alias}.category_id AND (${['XXX','ADULT','ADULTS','ADULTE','ADULTES','18+'].map(word=>`${label} LIKE '% ${word} %'`).join(' OR ')})) AND NOT EXISTS(SELECT 1 FROM aggregation_payloads raw WHERE raw.legacy_id=${alias}.id AND raw.kind='${kind}' AND json_extract(raw.payload,'$.is_adult') IN(1,'1'))`;
}
export const providerPayloadHead = 'INSERT INTO aggregation_payloads(playlist_id,kind,legacy_id,payload)';
// An entry the provider sent again unchanged is left as it is: SQLite compares, no page is rewritten.
export const providerPayloadConflict = 'ON CONFLICT(playlist_id,kind,legacy_id) DO UPDATE SET payload=excluded.payload WHERE aggregation_payloads.payload IS NOT excluded.payload';
export function serializeProviderPayload(payload: unknown) {
  const value = JSON.stringify(payload);
  if (value.length > 128_000) throw new Error('Provider metadata record exceeds limit');
  return value;
}

function parsePayload(value: string | null): Record<string, unknown> {
  try { const parsed: unknown = JSON.parse(value ?? '{}'); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}; } catch { return {}; }
}
/** Batch transactions of one rebuild share a dedicated connection, opened on the first batch. */
function batchWriter(db: DB) {
  let opened: ReturnType<typeof openBatchWriter> | null = null;
  return {
    async transaction(task: (tx: DB) => Promise<void>) {
      // Test doubles of the database module may not provide a dedicated connection.
      if (typeof openBatchWriter === 'function') {
        opened ??= openBatchWriter();
        return (await opened).transaction(task);
      }
      if (db.withExclusiveTransactionAsync) return db.withExclusiveTransactionAsync(tx => task(tx as DB));
      return db.withTransactionAsync(() => task(db));
    },
    async close() { if (opened) await opened.then(writer => writer.close(), () => undefined); },
    /** The Rust core's classification pass on this connection, when it holds it (Android). */
    async aggregation() {
      if (typeof openBatchWriter !== 'function') return null;
      opened ??= openBatchWriter();
      return (await opened).aggregation ?? null;
    },
  };
}
/**
 * Indexes only the catalog's screens read (`migrations.ts`), on rows every batch writes at random places:
 * a third of the pages each batch wrote. Until the first pass is over the screens read the provider's rows
 * (`ready()`), so that pass builds them once, at its end, in about a second.
 */
const PRESENTATION_INDEXES = [
  ['canonical_kind_recent', 'canonical_contents(kind, adult, release_year DESC, updated_at DESC, search_key, id)'],
  ['canonical_kind_adult', 'canonical_contents(kind, adult, search_key, id)'],
  ['canonical_category_contents', 'canonical_assignments(category_id, canonical_id)'],
] as const;
/** What `prepareAggregation` and `aggregateBatch` of the core report (`core/src/aggregate.rs`). */
type CoreBatch = { rows: number; lastPageKey: string; skipped: boolean; processed: number; unchanged: number; created: number; merged: number;
  proposed: number; unresolved: number; channels: boolean; channelsChanged: boolean; sourceIds: string[]; searchIds: string[]; stages: Record<string, number> };
const CORE_COUNTS = ['processed', 'unchanged', 'created', 'merged', 'proposed', 'unresolved'] as const;
function addCoreBatch(metrics: AggregationMetrics, batch: CoreBatch) {
  for (const name of CORE_COUNTS) metrics[name] += batch[name];
  for (const [stage, duration] of Object.entries(batch.stages)) metrics.stages[stage] = (metrics.stages[stage] ?? 0) + duration;
}
async function revision(db: DB) {
  return JSON.stringify([liveCatalogPreferences.revision(), await db.getFirstAsync(`SELECT c.value AS catalog, a.value AS payloads,
    (SELECT json_group_array(json_object('id',id,'kind',source_kind)) FROM (SELECT id,source_kind FROM playlists ORDER BY id)) AS sources
    FROM catalog_revision c CROSS JOIN aggregation_clock a`)]);
}
const legacySections = [`
 SELECT '0:'||m.id AS page_key,m.id,m.playlist_id,m.name,'channel' AS kind,m.stream_url AS url,NULL AS provider_id,m.language,m.country,
   NULL AS year,NULL AS genre,NULL AS season,NULL AS episode,NULL AS parent_id,NULL AS parent_name,NULL AS duration,m.tvg_id,m.is_favorite FROM channels m
 `,`SELECT '1:'||m.id AS page_key,m.id,m.playlist_id,m.name,'movie' AS kind,m.stream_url AS url,m.external_id AS provider_id,NULL AS language,NULL AS country,m.release_year AS year,m.genre,NULL AS season,NULL AS episode,NULL AS parent_id,NULL AS parent_name,NULL AS duration,NULL AS tvg_id,m.is_favorite FROM movies m
   WHERE NOT EXISTS(SELECT 1 FROM aggregation_materialized x WHERE x.kind='movie' AND x.legacy_id=m.id)
 `,`SELECT '2:'||m.id AS page_key,m.id,m.playlist_id,m.name,'series' AS kind,NULL AS url,m.external_id AS provider_id,NULL AS language,NULL AS country,m.release_year AS year,m.genre,NULL AS season,NULL AS episode,NULL AS parent_id,NULL AS parent_name,NULL AS duration,NULL AS tvg_id,m.is_favorite FROM series m
   WHERE NOT EXISTS(SELECT 1 FROM aggregation_materialized x WHERE x.kind='series' AND x.legacy_id=m.id)
 `,`SELECT '3:'||m.id AS page_key,m.id,s.playlist_id,m.name,'episode' AS kind,m.stream_url AS url,NULL AS provider_id,NULL AS language,NULL AS country,s.release_year AS year,s.genre,m.season_number AS season,m.episode_number AS episode,m.series_id AS parent_id,s.name AS parent_name,m.duration_seconds AS duration,NULL AS tvg_id,0 AS is_favorite FROM episodes m JOIN series s ON s.id=m.series_id
   WHERE NOT EXISTS(SELECT 1 FROM aggregation_materialized x WHERE x.kind='episode' AND x.legacy_id=m.id)`];

const sectionRows = (section: number, where: string) => `WITH raw AS (${legacySections[section]}) SELECT raw.*,p.source_kind,
    COALESCE(c.name,'') AS category,pl.payload FROM raw JOIN playlists p ON p.id=raw.playlist_id
    LEFT JOIN aggregation_payloads pl ON pl.playlist_id=raw.playlist_id AND pl.kind=raw.kind AND pl.legacy_id=raw.id
    LEFT JOIN categories c ON c.id=CASE raw.kind
      WHEN 'channel' THEN (SELECT category_id FROM channels WHERE id=raw.id)
      WHEN 'movie' THEN (SELECT category_id FROM movies WHERE id=raw.id)
      WHEN 'series' THEN (SELECT category_id FROM series WHERE id=raw.id) END
    WHERE ${where}`;
async function page(db: DB, cursor: string, limit: number): Promise<Row[]> {
  const rows:Row[]=[];
  const first=cursor?Number(cursor[0]):0;
  for(let section=first;section<legacySections.length&&rows.length<limit;section++){
    const values=await db.getAllAsync<Row>(sectionRows(section,'raw.id>? ORDER BY raw.id LIMIT ?'),section===first?cursor.slice(2):'',limit-rows.length);
    rows.push(...values);
  }
  return rows;
}
const sectionOf: Record<string, number> = { channel: 0, movie: 1, series: 2, episode: 3 };
/** Sources normalized again from the provider's entry, as a pass reads them: source rows keep no
 * normalized copy. Keyed by source id; a source without its entry (a materialized series) is left out. */
async function normalizedSources(db: DB, sources: { origin_kind: string; origin_id: string }[]) {
  const rows: Row[] = [];
  for (const source of sources) {
    const section = sectionOf[source.origin_kind];
    const row = section === undefined ? null : await db.getFirstAsync<Row>(sectionRows(section, 'raw.id=?'), source.origin_id);
    if (row) rows.push(row);
  }
  const raws = rows.map(rawContent);
  const { contents } = raws.length ? await normalizeOffThread(raws.map(normalizationInput), aggregationRules) : { contents: [] as NormalizedContent[] };
  return new Map(raws.map((raw, i) => [raw.sourceId, contents[i]!]));
}
function rawContent(row: Row): RawContent {
  const payload = parsePayload(row.payload);
  return { sourceId: aggregationSourceId(row.playlist_id, row.kind, row.id), playlistId: row.playlist_id,
    legacyKind: row.kind, legacyId: row.id, sourceKind: row.source_kind, providerId: row.provider_id,
    name: row.name, category: row.category, url: row.url ?? undefined, tvgId: row.tvg_id,
    language: row.source_kind === 'xtream' ? null : row.language, country:row.source_kind==='xtream'?null:row.country,
    year: row.year, genre: row.genre, season: row.season, episode: row.episode,
    duration: row.duration, parentId: row.parent_id, payload: { ...payload, parentName: row.parent_name } };
}
/** A source as classification reads it: its own fields and, from the provider payload, only the fields listed in
 * NORMALIZE_PAYLOAD_FIELDS plus parentName (the series title an episode without a parent id is grouped under). */
export function normalizationInput(raw: RawContent): RawContent {
  const payload: Record<string, unknown> = {};
  for (const field of [...NORMALIZE_PAYLOAD_FIELDS, 'parentName']) if (raw.payload[field] !== undefined) payload[field] = raw.payload[field];
  return { ...raw, payload };
}
const titleRank = (language: string | null, preferred: string) => language === preferred ? 3 : language === 'en' ? 2 : language ? 0 : 1;
/**
 * Value written to a movie or series identity that already has copies: its title stays in the
 * preferred language (app language, then English or untagged original titles), and a copy without
 * a year keeps the year already known. Captured at indexing time: a language switch applies at the
 * next indexing, while the default version (`aggregation_sources.language`) follows it at once.
 */
function mergedValue(value: NormalizedContent, holder: CanonicalContent | null, preferred: string): NormalizedContent {
  if (!holder || (value.kind !== 'movie' && value.kind !== 'series')) return value;
  const keepTitle = value.metadata.title?.origin !== 'user' && Boolean(holder.title) && titleRank(holder.language, preferred) > titleRank(value.language, preferred);
  const keepYear = value.year === null && holder.year !== null;
  if (!keepTitle && !keepYear) return value;
  const merged = { ...value, metadata: { ...value.metadata } };
  if (keepYear) merged.year = holder.year;
  if (keepTitle) {
    merged.title = holder.title; merged.key = holder.key; merged.language = holder.language;
    for (const field of ['title', 'language'] as const) { const kept = holder.metadata[field]; if (kept) merged.metadata[field] = kept; else delete merged.metadata[field]; }
  }
  return merged;
}
/** Provider reference of an identity: only movies and series are grouped by it. */
const providerRef = (value: NormalizedContent) => value.kind === 'movie' || value.kind === 'series' ? value.tmdbHint : null;
// `verified` lets batch callers skip the per-row lookup: only verified rows keep fields.
async function insertCanonical(db: DB, id: string, value: NormalizedContent, parent: string | null, verified?: ReadonlySet<string>) {
  const existing = verified && !verified.has(id) ? null : await db.getFirstAsync<{ status: string; metadata_json: string }>('SELECT status,metadata_json FROM canonical_contents WHERE id=?', id);
  if (existing?.status === 'verified') keepVerifiedFields(value, existing.metadata_json);
  const now = new Date().toISOString();
  await db.runAsync(`INSERT INTO ${canonicalUpsertHead} VALUES(?,?,?,?,?,?,?,?,?,?,?, ?,?,?,?) ${canonicalUpsertTail}`,
  id, value.kind, value.title, value.key, value.year, parent, value.season, value.episode, value.episodeEnd,
  JSON.stringify(value), 'unresolved', value.adult ? 1 : 0, now, now, providerRef(value));
}
const canonicalUpsertHead = 'canonical_contents(id,kind,title,search_key,release_year,parent_id,season_number,episode_number,episode_end,metadata_json,status,adult,created_at,updated_at,provider_ref)';
const canonicalUpsertTail = `ON CONFLICT(id) DO UPDATE SET title=excluded.title,search_key=excluded.search_key,
    release_year=excluded.release_year,parent_id=excluded.parent_id,season_number=excluded.season_number,episode_number=excluded.episode_number,
    episode_end=excluded.episode_end,metadata_json=excluded.metadata_json,adult=excluded.adult,updated_at=excluded.updated_at,provider_ref=excluded.provider_ref`;
/**
 * A source row keeps what the screens and the next pass read, in columns: its name, address, language,
 * country, quality and genres, and the hash of its normalization input (`raw_hash`). `raw_json` and
 * `normalized_json` are left empty: they held 1.5 kB a source (400 MB for a large source, a third of the
 * pages each batch wrote).
 */
const sourceUpsertHead = "INSERT INTO aggregation_sources(id,playlist_id,origin_kind,origin_id,legacy_kind,legacy_id,provider_id,canonical_id,raw_json,normalized_json,raw_hash,name,url,country,quality,genres,decision_json,fingerprint,language,available) VALUES";
const sourceUpsertTail = ` ON CONFLICT(id) DO UPDATE SET legacy_kind=excluded.legacy_kind,legacy_id=excluded.legacy_id,
    provider_id=excluded.provider_id,canonical_id=excluded.canonical_id,raw_json=excluded.raw_json,normalized_json=excluded.normalized_json,
    raw_hash=excluded.raw_hash,name=excluded.name,url=excluded.url,country=excluded.country,quality=excluded.quality,genres=excluded.genres,decision_json=excluded.decision_json,fingerprint=excluded.fingerprint,language=excluded.language,available=1`;
/**
 * Whether this pass leaves the word index to a rebuild at its end: 'unreadable' when the index has nothing
 * worth reading (empty, or not built), 'readable' when it is kept for searches meanwhile, null to update it
 * batch by batch. New titles are estimated as provider entries without an aggregation source.
 */
export async function deferredSearchIndex(db: DB): Promise<'readable' | 'unreadable' | null> {
  if (!await searchIndexReady(db) || !await db.getFirstAsync('SELECT 1 AS found FROM search_documents LIMIT 1')) return 'unreadable';
  // Already owed by a pass interrupted after it left the index: updating it batch by batch is wasted.
  if ((await db.getFirstAsync<{ rebuild: number }>('SELECT rebuild FROM search_index_state WHERE id=1'))?.rebuild) return 'readable';
  const counts = await db.getFirstAsync<{ payloads: number; sources: number }>('SELECT (SELECT COUNT(*) FROM aggregation_payloads) AS payloads,(SELECT COUNT(*) FROM aggregation_sources) AS sources');
  const expected = Math.max(0, (counts?.payloads ?? 0) - (counts?.sources ?? 0));
  if (expected < SEARCH_REBUILD_AFTER) return null;
  // Bounded count: only whether the index holds more than four times the expected titles matters.
  const indexed = (await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM search_documents LIMIT ${expected * 4 + 1})`))?.n ?? 0;
  return indexed <= expected * 4 ? 'readable' : null;
}
type Bind = string | number | null;
// One multi-row statement per chunk (direct call: no prepare/finalize round trips for small batches).
async function runValues(db: DB, head: string, rows: readonly (readonly Bind[])[], tail = '') {
  if (!rows.length) return;
  const width = rows[0]!.length, size = Math.max(1, Math.floor(4000 / width)), tuple = `(${Array(width).fill('?').join(',')})`;
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size);
    await db.runAsync(`${head}${chunk.map(() => tuple).join(',')}${tail}`, ...chunk.flat());
  }
}
type CanonicalRow = { rid: number; id: string; kind: string; search_key: string; release_year: number | null; parent_id: string | null;
  season_number: number | null; episode_number: number | null; episode_end: number | null; metadata_json: string; provider_ref: string | null };
const canonicalColumns = 'rowid AS rid,id,kind,search_key,release_year,parent_id,season_number,episode_number,episode_end,metadata_json,provider_ref';
type AssignmentOp = { type: 'delete'; keepTmdb: boolean } | { type: 'explicit'; genres: readonly string[]; origin: string; confidence: number }
  | { type: 'sources'; origin: string; confidence: number };
const byIndexOrder = (a: CanonicalRow, b: CanonicalRow) => a.release_year === b.release_year ? a.rid - b.rid
  : a.release_year === null ? -1 : b.release_year === null ? 1 : a.release_year - b.release_year;

/** Copies preferred by the user (`prioritize`), which a pass does not wait for: their priority orders the sources. */
let preferredCopies = 0;

/**
 * Genres of the sources of identities created by this pass, in the order SQLite reads them back
 * (`aggregation_by_canonical`: new sources by insertion order, each source's genres in order, first
 * occurrence kept as `SELECT DISTINCT` does). Such an identity's genres are written from memory instead
 * of reading every copy's normalized JSON again: a title found in 30 folders read 30 rows of 2 KB at
 * each new copy (34 s of a 331 s first import on an Android TV emulator). Only that read is replaced:
 * deletions, other genres (by hand, TMDB, the provider's details) and `other` go through the same
 * statements. An identity goes back to SQLite for good when one of its sources is not in memory in
 * SQLite's order: a source that existed before the pass, or an M3U entry (which writes sources itself).
 * Every identity does once a copy is preferred meanwhile (`prioritize`): SQLite reads that copy last.
 */
export class PassGenres {
  private readonly epoch = preferredCopies;
  private readonly created = new Set<string>();
  private readonly elsewhere = new Set<string>();
  private readonly genres = new Map<string, Set<string>>();
  create(id: string) { this.created.add(id); }
  leave(id: string) { this.elsewhere.add(id); this.genres.delete(id); }
  add(id: string, genres: readonly unknown[]) {
    if (!this.created.has(id) || this.elsewhere.has(id)) return;
    // json_each returns other JSON values as other SQL types: left to SQLite.
    if (!genres.every(genre => typeof genre === 'string')) { this.leave(id); return; }
    const known = this.genres.get(id) ?? new Set<string>();
    for (const genre of genres as readonly string[]) known.add(genre);
    this.genres.set(id, known);
  }
  /** The identity's genres, or null when SQLite must read its sources. */
  of(id: string): ReadonlySet<string> | null {
    if (preferredCopies !== this.epoch) return null;
    return this.created.has(id) && !this.elsewhere.has(id) ? this.genres.get(id) ?? new Set() : null;
  }
}

/**
 * Writes of one rebuild batch, deferred and flushed as a few multi-row statements.
 * Every read made while rows are pending sees the same state as immediate writes:
 * - canonical rows: DB rows not written in this batch + `dirty` rows, sorted like the
 *   SQLite index scans they replace (release_year then rowid; new rows get rowids after
 *   all existing ones, in first-write order, exactly as the flush assigns them);
 * - sources: DB rows not written in this batch + `dirtySources`;
 * - assignments replay per identity in original order, one op per identity per round
 *   (ops on different identities commute). A `sources` op reads sources at flush time, so
 *   the batch is flushed before a source leaves an identity that has one pending; sources
 *   entering an identity are always followed by a delete+reinsert of that identity.
 */
class AggregationBatch {
  readonly dirty = new Map<string, CanonicalRow>();
  // Dirty ids per kind+key: candidate lookups stay linear in the batch instead of quadratic.
  private readonly dirtyGroups = new Map<string, Set<string>>();
  // Same for kind+provider reference: copies of one title found whatever their cleaned names.
  private readonly dirtyRefs = new Map<string, Set<string>>();
  readonly dirtySources = new Map<string, { canonical_id: string; playlist_id: string }>();
  private readonly known = new Map<string, CanonicalRow | null>();
  private readonly groups = new Map<string, CanonicalRow[]>();
  private readonly refGroups = new Map<string, CanonicalRow[]>();
  private canonicals = new Map<string, Bind[]>();
  private identified = new Set<string>();
  private sources: Bind[][] = [];
  private assignments = new Map<string, AssignmentOp[]>();
  private nextRid = 2 ** 52;
  /** Identities whose title or sources changed in this batch: their search words are rewritten. */
  readonly searchIds = new Set<string>();
  // One timestamp per batch transaction: per-row dates cost more than they tell on TV devices.
  private readonly now = new Date().toISOString();
  /** `anyUnavailable`: whether any source was unavailable when the rebuild started (see `rebuildBatches`). */
  constructor(private readonly db: DB, private readonly stages: Record<string, number> = {}, private readonly anyUnavailable = true,
    private readonly passGenres: PassGenres | null = null) {}
  private time(stage: string, startedAt: number) { this.stages[stage] = (this.stages[stage] ?? 0) + Date.now() - startedAt; }

  async prefetch(lookups: readonly { kind: string; key: string; ref: string | null }[], ids: readonly string[]) {
    const kinds = [...new Set(lookups.map(l => l.kind))], keys = [...new Set(lookups.map(l => l.key))], unique = [...new Set(ids)];
    const refLookups = lookups.filter(l => l.ref), refKinds = [...new Set(refLookups.map(l => l.kind))], refs = [...new Set(refLookups.map(l => l.ref!))];
    const clauses = [...unique.length ? [`id IN(${unique.map(() => '?').join(',')})`] : [],
      ...keys.length ? [`(kind IN(${kinds.map(() => '?').join(',')}) AND search_key IN(${keys.map(() => '?').join(',')}))`] : [],
      ...refs.length ? [`(kind IN(${refKinds.map(() => '?').join(',')}) AND provider_ref IN(${refs.map(() => '?').join(',')}))`] : []];
    if (!clauses.length) return;
    const rows = await this.db.getAllAsync<CanonicalRow>(`SELECT ${canonicalColumns} FROM canonical_contents WHERE ${clauses.join(' OR ')}`,
      ...unique, ...keys.length ? [...kinds, ...keys] : [], ...refs.length ? [...refKinds, ...refs] : []);
    for (const id of unique) this.known.set(id, null);
    for (const row of rows) this.known.set(row.id, row);
    for (const { kind, key, ref } of lookups) { this.groups.set(`${kind}\u0000${key}`, []); if (ref) this.refGroups.set(`${kind}\u0000${ref}`, []); }
    for (const row of rows) {
      this.groups.get(`${row.kind}\u0000${row.search_key}`)?.push(row);
      if (row.provider_ref) this.refGroups.get(`${row.kind}\u0000${row.provider_ref}`)?.push(row);
    }
  }
  async row(id: string): Promise<CanonicalRow | null> {
    const dirty = this.dirty.get(id);
    if (dirty) return dirty;
    if (!this.known.has(id)) this.known.set(id, await this.db.getFirstAsync<CanonicalRow>(`SELECT ${canonicalColumns} FROM canonical_contents WHERE id=?`, id));
    return this.known.get(id)!;
  }
  /** Same rows and order as `kind=? AND search_key=? AND (release_year IS ? OR release_year IS NULL OR ? IS NULL) LIMIT 8`. */
  async candidates(kind: string, key: string, year: number | null, ref: string | null = null) {
    let group = this.groups.get(`${kind}\u0000${key}`);
    if (!group) {
      group = await this.db.getAllAsync<CanonicalRow>(`SELECT ${canonicalColumns} FROM canonical_contents WHERE kind=? AND search_key=?`, kind, key);
      this.groups.set(`${kind}\u0000${key}`, group);
    }
    const pool = group.filter(row => !this.dirty.has(row.id));
    // The sort below is total (rowids are unique), so the push order does not matter.
    for (const id of this.dirtyGroups.get(`${kind}\u0000${key}`) ?? []) pool.push(this.dirty.get(id)!);
    const compatible = (row: CanonicalRow) => row.release_year === year || row.release_year === null || year === null;
    const byKey = pool.filter(compatible).sort(byIndexOrder).slice(0, 8);
    if (!ref) return byKey;
    // Copies sharing the provider reference come first: titles differ across dubs (`Le Parrain`).
    let refGroup = this.refGroups.get(`${kind}\u0000${ref}`);
    if (!refGroup) {
      refGroup = await this.db.getAllAsync<CanonicalRow>(`SELECT ${canonicalColumns} FROM canonical_contents WHERE kind=? AND provider_ref=?`, kind, ref);
      this.refGroups.set(`${kind}\u0000${ref}`, refGroup);
    }
    const refPool = refGroup.filter(row => !this.dirty.has(row.id));
    for (const id of this.dirtyRefs.get(`${kind}\u0000${ref}`) ?? []) refPool.push(this.dirty.get(id)!);
    const byRef = refPool.filter(compatible).sort(byIndexOrder).slice(0, 8);
    return [...byRef, ...byKey.filter(row => !byRef.some(other => other.id === row.id))];
  }
  /** Same rows and order as the `canonical_parent` index lookup of episode coordinates (LIMIT 8). */
  async episodeCandidates(parent: string, season: number, episode: number, end: number | null) {
    const pool = (await this.db.getAllAsync<CanonicalRow>(`SELECT ${canonicalColumns} FROM canonical_contents WHERE kind='episode' AND parent_id=? AND season_number=? AND episode_number=? AND episode_end IS ?`, parent, season, episode, end))
      .filter(row => !this.dirty.has(row.id));
    for (const row of this.dirty.values()) if (row.kind === 'episode' && row.parent_id === parent && row.season_number === season && row.episode_number === episode && row.episode_end === end) pool.push(row);
    return pool.sort((a, b) => a.rid - b.rid).slice(0, 8);
  }
  async canonical(id: string, value: NormalizedContent, parent: string | null, verified: ReadonlySet<string>) {
    this.searchIds.add(id);
    const before = await this.row(id);
    if (!before) this.passGenres?.create(id);
    if (before && verified.has(id)) keepVerifiedFields(value, before.metadata_json);
    const now = this.now, json = JSON.stringify(value), pending = this.canonicals.get(id);
    // First write of a cycle keeps kind/created_at (INSERT), later writes only change UPDATE columns.
    this.canonicals.set(id, [id, pending?.[1] ?? value.kind, value.title, value.key, value.year, parent, value.season, value.episode, value.episodeEnd,
      json, 'unresolved', value.adult ? 1 : 0, pending?.[12] ?? now, now, providerRef(value)]);
    const kind = before?.kind ?? value.kind;
    const previous = this.dirty.get(id), ref = providerRef(value);
    if (previous) this.dirtyGroups.get(`${previous.kind}\u0000${previous.search_key}`)?.delete(id);
    if (previous?.provider_ref) this.dirtyRefs.get(`${previous.kind}\u0000${previous.provider_ref}`)?.delete(id);
    this.dirty.set(id, { rid: before?.rid ?? this.nextRid++, id, kind, search_key: value.key, release_year: value.year,
      parent_id: parent, season_number: value.season, episode_number: value.episode, episode_end: value.episodeEnd, metadata_json: json, provider_ref: ref });
    const groupKey = `${kind}\u0000${value.key}`, group = this.dirtyGroups.get(groupKey);
    if (group) group.add(id); else this.dirtyGroups.set(groupKey, new Set([id]));
    if (ref) { const refKey = `${kind}\u0000${ref}`, refs = this.dirtyRefs.get(refKey); if (refs) refs.add(id); else this.dirtyRefs.set(refKey, new Set([id])); }
    return json;
  }
  identify(id: string) { this.identified.add(id); }
  /** `genres`: those serialized in the source's normalized JSON (`values[9]`). */
  async source(values: Bind[], previousCanonical: string | null, genres: readonly unknown[] = []) {
    const [id, playlist] = values as [string, string], canonical = values[7] as string;
    this.searchIds.add(canonical);
    if (previousCanonical) this.searchIds.add(previousCanonical);
    // A source that existed before the pass, or an M3U entry, is not in the identity's genres in memory.
    if (previousCanonical || values[2] === 'channel') { this.passGenres?.leave(canonical); if (previousCanonical) this.passGenres?.leave(previousCanonical); }
    else this.passGenres?.add(canonical, genres);
    if (previousCanonical && previousCanonical !== canonical && this.assignments.get(previousCanonical)?.some(op => op.type === 'sources')) await this.flush();
    this.sources.push([...values, 1]);
    this.dirtySources.set(id, { canonical_id: canonical, playlist_id: playlist });
  }
  assign(id: string, op: AssignmentOp) {
    if (op.type === 'explicit' && !op.genres.length) return;
    const ops = this.assignments.get(id);
    if (ops) ops.push(op); else this.assignments.set(id, [op]);
  }
  private excluded() {
    const ids = [...this.dirtySources.keys()];
    return { sql: ids.length ? ` AND id NOT IN(${ids.map(() => '?').join(',')})` : '', ids };
  }
  async seriesSource(playlist: string, seriesId: string) {
    const dirty = this.dirtySources.get(aggregationSourceId(playlist, 'series', seriesId));
    if (dirty) return dirty.canonical_id;
    return (await this.db.getFirstAsync<{ canonical_id: string }>(`SELECT canonical_id FROM aggregation_sources WHERE playlist_id=? AND origin_kind='series' AND origin_id=?`, playlist, seriesId))?.canonical_id ?? null;
  }
  async hasAvailableSource(canonical: string, playlist: string) {
    for (const source of this.dirtySources.values()) if (source.canonical_id === canonical && source.playlist_id === playlist) return true;
    const { sql, ids } = this.excluded();
    return Boolean(await this.db.getFirstAsync(`SELECT id FROM aggregation_sources WHERE canonical_id=? AND playlist_id=? AND available=1${sql} LIMIT 1`, canonical, playlist, ...ids));
  }
  /** Batch sources are always available, so only untouched unavailable rows can match. */
  async movedEndpoint(canonical: string, playlist: string, url: string) {
    // Asked for every copy of a title with a known year (55,000 times for a 130,000-movie import):
    // without any unavailable source (a first import) the answer is no.
    if (!this.anyUnavailable) return false;
    const { sql, ids } = this.excluded();
    return Boolean(await this.db.getFirstAsync(`SELECT id FROM aggregation_sources WHERE canonical_id=? AND playlist_id=? AND available=0 AND url=?${sql} LIMIT 1`, canonical, playlist, url, ...ids));
  }
  async flush() {
    const canonicals = [...this.canonicals.values()], identified = [...this.identified], sources = this.sources, assignments = [...this.assignments];
    this.canonicals = new Map(); this.identified = new Set(); this.sources = []; this.assignments = new Map();
    let at = Date.now();
    await runValues(this.db, `INSERT INTO ${canonicalUpsertHead} VALUES`, canonicals, ` ${canonicalUpsertTail}`);
    if (identified.length) await this.db.runAsync(`UPDATE canonical_contents SET status=CASE WHEN status='verified' THEN status ELSE 'identified' END WHERE id IN(${identified.map(() => '?').join(',')})`, ...identified);
    this.time('writeCanonicals', at); at = Date.now();
    await runValues(this.db, sourceUpsertHead, sources, sourceUpsertTail);
    this.time('writeSources', at); at = Date.now();
    for (let round = 0; ; round++) {
      const ops = assignments.flatMap(([id, list]) => list.length > round ? [[id, list[round]!] as const] : []);
      if (!ops.length) break;
      for (const keepTmdb of [false, true]) {
        const ids = ops.flatMap(([id, op]) => op.type === 'delete' && op.keepTmdb === keepTmdb ? [id] : []);
        if (ids.length) await this.db.runAsync(`DELETE FROM canonical_assignments WHERE ${keepTmdb ? "origin NOT IN('user','tmdb')" : "origin<>'user'"} AND canonical_id IN(${ids.map(() => '?').join(',')})`, ...ids);
      }
      await runValues(this.db, 'INSERT OR IGNORE INTO canonical_assignments(canonical_id,category_id,origin,confidence) VALUES',
        ops.flatMap(([id, op]) => op.type === 'explicit' ? [...new Set(op.genres)].map(genre => [id, genre, op.origin, op.confidence]) : []));
      const sourced = ops.flatMap(([id, op]) => op.type === 'sources' ? [{ id, op, genres: this.passGenres?.of(id) ?? null }] : []);
      // Same rows in the same order as the statement below, which reads every available copy.
      if (sourced.length && sourced.every(entry => entry.genres)) await runValues(this.db, 'INSERT OR IGNORE INTO canonical_assignments(canonical_id,category_id,origin,confidence) VALUES',
        sourced.flatMap(({ id, op, genres }) => [...genres!].map(genre => [id, genre, op.origin, op.confidence])));
      else await runValues(this.db, 'WITH t(cid,origin,confidence) AS (VALUES', sourced.map(({ id, op }) => [id, op.origin, op.confidence]),
        `) INSERT OR IGNORE INTO canonical_assignments(canonical_id,category_id,origin,confidence)
        SELECT DISTINCT t.cid,j.value,t.origin,t.confidence FROM t JOIN aggregation_sources s ON s.canonical_id=t.cid AND s.available=1,json_each(s.genres) j`);
      // A copy classified elsewhere (`PT/BR - TERROR`) classifies the whole identity: drop `other`.
      const merged = ops.flatMap(([id, op]) => op.type === 'sources' ? [id] : []);
      if (merged.length) await this.db.runAsync(`DELETE FROM canonical_assignments WHERE category_id='other' AND canonical_id IN(${merged.map(() => '?').join(',')})
        AND EXISTS(SELECT 1 FROM canonical_assignments b JOIN canonical_categories k ON k.id=b.category_id WHERE b.canonical_id=canonical_assignments.canonical_id AND k.axis IN('theme','genre','custom') AND b.category_id<>'other')`, ...merged);
    }
    this.time('writeGenres', at);
  }
}
function verifiedGenreIds(genres: unknown) {
  if (!Array.isArray(genres)) return [];
  return genres.flatMap(genre => genre && typeof genre === 'object' && 'id' in genre && tmdbGenreIds[Number(genre.id)] ? [tmdbGenreIds[Number(genre.id)]!] : []);
}
function keepVerifiedFields(value: NormalizedContent, metadataJson: string) {
  const verified = JSON.parse(metadataJson) as NormalizedContent;
  for (const [key, field] of Object.entries(verified.metadata)) if (field.verified && value.metadata[key]?.origin !== 'user') value.metadata[key] = field;
  const enriched=verified.metadata.enrichment?.value as Record<string,unknown>|undefined;
  if(value.metadata.title?.origin!=='user'&&typeof enriched?.title==='string')value.metadata.title={value:enriched.title,origin:'tmdb',confidence:100,verified:true};
  if (value.metadata.title?.verified) { value.title = String(value.metadata.title.value); value.key = value.title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  if (value.metadata.year?.verified&&typeof value.metadata.year.value==='number') value.year = value.metadata.year.value;
}

async function materializeM3u(db: DB, raw: RawContent, value: NormalizedContent, canonicalId: string, parent: string | null) {
  if (raw.legacyKind !== 'channel' || value.kind === 'live' || value.kind === 'unresolved') return { kind: raw.legacyKind, id: raw.legacyId };
  const id = `m3u-${value.kind}:${raw.legacyId}`;
  if (value.kind === 'movie') {
    await db.runAsync(`INSERT INTO movies(id,playlist_id,name,display_name,sort_name,stream_url,release_year) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,display_name=excluded.display_name,sort_name=excluded.sort_name,stream_url=excluded.stream_url,release_year=excluded.release_year`,
    id, raw.playlistId, raw.name, value.title, value.key, raw.url ?? '', value.year);
  } else if (value.kind === 'series') {
    await db.runAsync(`INSERT INTO series(id,playlist_id,name,display_name,sort_name) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,display_name=excluded.display_name,sort_name=excluded.sort_name`, id, raw.playlistId, raw.name, value.title, value.key);
  } else {
    const linkedSeries=parent?await db.getFirstAsync<{legacy_id:string}>(`SELECT legacy_id FROM aggregation_sources WHERE canonical_id=? AND playlist_id=? AND origin_kind='materialized-series' LIMIT 1`,parent,raw.playlistId):null;
    const seriesId = linkedSeries?.legacy_id??`m3u-series:${raw.playlistId}:${parent ?? canonicalId}`;
    await db.runAsync(`INSERT INTO series(id,playlist_id,name,display_name,sort_name) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name`,
      seriesId, raw.playlistId, value.seriesTitle ?? value.title, value.seriesTitle ?? value.title, value.key);
    await db.runAsync(`INSERT OR IGNORE INTO aggregation_materialized(kind,legacy_id,source_id) VALUES('series',?,?)`, seriesId, raw.sourceId);
    if (parent) {
      const seriesSource = aggregationSourceId(raw.playlistId,'materialized-series',seriesId);
      await db.runAsync(`INSERT INTO aggregation_sources(id,playlist_id,origin_kind,origin_id,legacy_kind,legacy_id,canonical_id,raw_json,normalized_json,name,country,quality,genres,decision_json,fingerprint,language)
        VALUES(?,?,'materialized-series',?,'series',?,?,'{}','',?,?,?,?,'{}','',?) ON CONFLICT(id) DO UPDATE SET available=1,name=excluded.name,country=excluded.country,quality=excluded.quality,genres=excluded.genres,language=excluded.language`,
        seriesSource, raw.playlistId, seriesId, seriesId, parent, value.seriesTitle ?? value.title, value.country, value.quality, JSON.stringify(value.genres), value.language);
    }
    await db.runAsync(`INSERT INTO episodes(id,series_id,season_number,episode_number,name,display_name,sort_name,stream_url) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET season_number=excluded.season_number,episode_number=excluded.episode_number,name=excluded.name,display_name=excluded.display_name,stream_url=excluded.stream_url`,
    id, seriesId, value.season ?? -1, value.episode ?? -1, raw.name, raw.name, value.key, raw.url ?? '');
  }
  await db.runAsync(`INSERT OR IGNORE INTO aggregation_materialized(kind,legacy_id,source_id) VALUES(?,?,?)`, value.kind, id, raw.sourceId);
  return { kind: value.kind as RawContent['legacyKind'], id };
}

export class AggregationRepository {
  async ready() {
    const db = await getDatabase();
    const job = await db.getFirstAsync<{ status: string; has_index?: number }>('SELECT status,has_index FROM aggregation_jobs WHERE id=1');
    return Boolean(job?.has_index || job?.status === 'ready');
  }
  async catalogPage(kind: 'movie' | 'series', filter: { query?: string; categoryId?: string; categoryIds?: string[]; favorites?: boolean; recent?: boolean; year?: number; country?: string; language?: string; quality?: string; sourceId?: string; unclassified?: boolean; hidden?:boolean; categorySize?: number; preferredThemes?:string[]; preferredCountries?:string[]; canonicalIds?: string[]; pool?: string[]; availability?: 'available' | 'unavailable' | 'all'; sort?: CatalogSort; addedSince?: string; minRating?: number; minYear?: number } = {}, offset = 0, limit = 48, withTotal = true): Promise<{ items: CanonicalCard[]; total: number }> {
    const db = await getDatabase();
    // Best rated: a ranking read down the rating index (the 200 best), never a sort of the whole
    // catalog (112 s on a TV emulator). The other filters then apply to that ranking.
    if (filter.sort === 'rating' && !filter.canonicalIds) {
      await ensureCatalogIndexes();
      const own = kind === 'movie' ? 'movies' : 'series';
      const rows = await db.getAllAsync<{ id: string }>(`SELECT rated.canonical_id AS id FROM ${own} m2 CROSS JOIN aggregation_sources rated ON rated.legacy_kind=? AND rated.legacy_id=m2.id AND rated.available=1
        WHERE m2.rating>=? AND m2.rating<${MAX_PLAUSIBLE_RATING}${filter.minYear ? ' AND m2.release_year>=?' : ''} ORDER BY m2.rating DESC LIMIT 600`, kind, filter.minRating ?? 1, ...filter.minYear ? [filter.minYear] : []);
      return this.catalogPage(kind, { ...filter, sort: undefined, minRating: undefined, minYear: undefined, canonicalIds: [...new Set(rows.map(row => row.id))].slice(0, 200) }, offset, limit, withTotal);
    }
    // Given identities are looked up by id: through the kind index, SQLite read every identity of the kind.
    const by = filter.canonicalIds || filter.pool ? '+' : '';
    const clauses = [`${by}c.kind=?`, catalogParental.allowed() ? '1=1' : `${by}c.adult=0`, `${filter.hidden?'':'NOT '}EXISTS(SELECT 1 FROM canonical_overrides o WHERE o.canonical_id=c.id AND json_extract(o.value_json,'$.hidden')=1)`];
    const params: (string | number)[] = [kind];
    if (filter.query?.trim() && await searchIndexReady(db)) {
      for (const range of termRanges(filter.query, 12)) { clauses.push(`c.id IN(SELECT canonical_id FROM search_terms WHERE ${range.sql})`); params.push(...range.params); }
    } else if (filter.query?.trim()) {
      const term = filter.query.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      for (const token of term.split(/\s+/).slice(0, 12)) {
        clauses.push(`(c.search_key LIKE ? ESCAPE '\\' OR EXISTS(SELECT 1 FROM aggregation_sources alias WHERE alias.canonical_id=c.id AND alias.name LIKE ? ESCAPE '\\'))`);
        const escaped = `%${token.replace(/[\\%_]/g, '\\$&')}%`; params.push(escaped, escaped);
      }
    }
    const categories = filter.categoryIds ?? (filter.categoryId ? [filter.categoryId] : []);
    if (categories.length) {
      // A small category is read from its own titles: tested title by title down the A to Z order, it walked
      // the whole catalog to find a dozen (a few hundred milliseconds each on a TV). A large one is found at once that way.
      const assigned = `SELECT a.canonical_id FROM canonical_categories category CROSS JOIN canonical_assignments a ON a.category_id=category.id WHERE category.hidden=0 AND COALESCE(category.merged_into,category.id) IN (${categories.map(() => '?').join(',')})`;
      clauses.push(filter.categorySize !== undefined && filter.categorySize <= SMALL_CATEGORY ? `c.id IN(${assigned})`
        : `EXISTS(SELECT 1 FROM canonical_assignments a JOIN canonical_categories category ON category.id=a.category_id WHERE a.canonical_id=c.id AND category.hidden=0 AND COALESCE(category.merged_into,category.id) IN (${categories.map(() => '?').join(',')}))`); params.push(...categories);
    }
    // Favorites are few: read them first instead of joining every identity to its user state.
    if (filter.favorites) clauses.push('COALESCE(u.is_favorite,0)=1', 'c.id IN(SELECT canonical_id FROM canonical_user_state WHERE is_favorite=1)');
    // Ranked selections (local suggestions): only these identities, in the given order.
    const ranked = filter.canonicalIds?.slice(0, 200) ?? null;
    if (ranked) { clauses.push(ranked.length ? `c.id IN(${ranked.map(() => '?').join(',')})` : '0'); params.push(...ranked); }
    // Candidates (`pool`): only these identities, in the page's own order.
    if (filter.pool) { clauses.push(filter.pool.length ? `c.id IN(${filter.pool.map(() => '?').join(',')})` : '0'); params.push(...filter.pool); }
    if (filter.year) { clauses.push('c.release_year=?'); params.push(filter.year); }
    // Latest first: a year still to come is a title (`Death Race 2050`) or an announcement (`Avatar 5`
    // · 2027, plot « TBA »), not a release: up to this year only. Filtering keeps
    // the `canonical_kind_recent` index usable, where an expression in ORDER BY would sort every identity.
    const recent = filter.recent || filter.sort === 'recent';
    if (recent) clauses.push(`(c.release_year IS NULL OR c.release_year<=${new Date().getFullYear()})`);
    // Added lately, or well rated, by the provider: read from the titles' own rows through their indexes
    // (`CROSS JOIN` keeps that order: from the sources, it read every title of the catalog).
    const own = kind === 'movie' ? 'movies' : 'series';
    if (filter.addedSince) { clauses.push(`c.id IN(SELECT added.canonical_id FROM ${own} m2 CROSS JOIN aggregation_sources added ON added.legacy_kind=? AND added.legacy_id=m2.id WHERE m2.added_at>=?)`); params.push(kind, filter.addedSince); }
    if (filter.minRating) { clauses.push(`c.id IN(SELECT rated.canonical_id FROM ${own} m2 CROSS JOIN aggregation_sources rated ON rated.legacy_kind=? AND rated.legacy_id=m2.id WHERE m2.rating>=? AND m2.rating<${MAX_PLAUSIBLE_RATING})`); params.push(kind, filter.minRating); }
    if (filter.unclassified) clauses.push(`EXISTS(SELECT 1 FROM canonical_assignments a WHERE a.canonical_id=c.id AND a.category_id='other')`);
    const sourceConditions = [filter.availability === 'all' ? '1=1' : filter.availability === 'unavailable' ? `s.available=0 AND NOT EXISTS(SELECT 1 FROM aggregation_sources online WHERE online.canonical_id=s.canonical_id AND online.available=1)` : 's.available=1'];
    if (filter.sourceId) { sourceConditions.push('s.playlist_id=?'); params.push(filter.sourceId); }
    for (const key of ['country', 'language', 'quality'] as const) if (filter[key]) { sourceConditions.push(`s.${key}=?`); params.push(filter[key]!); }
    const where = `WHERE ${clauses.join(' AND ')}`;
    const table = kind === 'movie' ? 'movies' : 'series';
    // A small indexed source lookup per selected identity avoids materializing raw JSON
    // and ranking every source for every rail/page.
    const base = `FROM canonical_contents c JOIN aggregation_sources s ON s.id=(SELECT s.id FROM aggregation_sources s WHERE s.canonical_id=c.id AND ${sourceConditions.join(' AND ')} ORDER BY s.available DESC,s.priority DESC,s.language IS ? DESC,s.id LIMIT 1) LEFT JOIN ${table} m ON m.id=s.legacy_id LEFT JOIN canonical_user_state u ON u.canonical_id=c.id ${where}`;
    // Parameters in the CTE precede the content filters in SQL.
    const sourceParams = params.splice(clauses.reduce((count, clause) => count + (clause.match(/\?/g)?.length ?? 0), 0));
    // The representative copy (opened by the card) is in the app language when one exists.
    const bindings = [...sourceParams, getAppLanguage(), ...params];
    const prefer=filter.preferredThemes?.slice(0,30)??[],countries=filter.preferredCountries?.slice(0,30)??[];
    if (!ranked && !filter.pool && (prefer.length || countries.length)) {
      // Suggestions from the declared tastes: the favorites and the latest titles of the preferred themes, read
      // down the index, are the candidates ranked below. Ranking every identity of the catalog (a country read
      // from each one's source) took 20 s on a PC for a real catalog, and held the home screen's reads behind it.
      // An announcement (a year still to come) is no suggestion: up to this year only, as in the latest titles.
      const candidates = `SELECT c.id FROM canonical_contents c LEFT JOIN canonical_user_state u ON u.canonical_id=c.id ${where} AND (c.release_year IS NULL OR c.release_year<=${new Date().getFullYear()}) AND EXISTS(SELECT 1 FROM aggregation_sources s WHERE s.canonical_id=c.id AND ${sourceConditions.join(' AND ')})`;
      const latest = `ORDER BY c.release_year DESC,c.updated_at DESC,c.search_key,c.id LIMIT ${POOL_SIZE}`;
      const favorites = await db.getAllAsync<{ id: string }>(`${candidates} AND c.id IN(SELECT canonical_id FROM canonical_user_state WHERE is_favorite=1) LIMIT 50`, ...params, ...sourceParams);
      const themed = prefer.length ? await db.getAllAsync<{ id: string }>(`${candidates} AND EXISTS(SELECT 1 FROM canonical_assignments a WHERE a.canonical_id=c.id AND a.category_id IN(${prefer.map(() => '?').join(',')})) ${latest}`, ...params, ...sourceParams, ...prefer) : [];
      const filler = themed.length < limit ? await db.getAllAsync<{ id: string }>(`${candidates} ${latest}`, ...params, ...sourceParams) : [];
      const pool = [...new Set([...favorites, ...themed, ...filler].map((row) => row.id))];
      return this.catalogPage(kind, { ...filter, pool }, offset, limit, withTotal);
    }
    if (!ranked && !filter.pool && filter.sort !== 'rating' && filter.sort !== 'added') {
      // An order of the identities alone: the page's identities first, from the index, then their cards. In one
      // query SQLite worked out the copy, genres and rating of every title tied in the order (3,000 titles of
      // the year on a real catalog, 16 to 37 s on a TV emulator) before keeping a page of them.
      const size = Math.min(200, Math.max(1, limit));
      const [page, count] = await Promise.all([
        db.getAllAsync<{ id: string }>(`SELECT c.id FROM canonical_contents c LEFT JOIN canonical_user_state u ON u.canonical_id=c.id ${where} AND EXISTS(SELECT 1 FROM aggregation_sources s WHERE s.canonical_id=c.id AND ${sourceConditions.join(' AND ')})
          ORDER BY ${recent ? 'c.release_year DESC,c.updated_at DESC,' : ''}c.search_key,c.id LIMIT ? OFFSET ?`, ...params, ...sourceParams, size, Math.max(0, offset)),
        !withTotal ? null : db.getFirstAsync<{ total: number }>(`SELECT COUNT(*) AS total FROM canonical_contents c LEFT JOIN canonical_user_state u ON u.canonical_id=c.id ${where} AND EXISTS(SELECT 1 FROM aggregation_sources s WHERE s.canonical_id=c.id AND ${sourceConditions.join(' AND ')})`, ...params,...sourceParams),
      ]);
      const items = page.length ? (await this.catalogPage(kind, { ...filter, canonicalIds: page.map((row) => row.id) }, 0, size, false)).items : [];
      return { items, total: count?.total ?? 0 };
    }
    const separator=String.fromCharCode(31),orderParams=[...ranked?.length?[`${separator}${ranked.join(separator)}${separator}`]:[],...prefer,...countries];
    const order=prefer.length||countries.length?`(COALESCE(u.is_favorite,0)*100 + ${prefer.length?`CASE WHEN EXISTS(SELECT 1 FROM canonical_assignments a WHERE a.canonical_id=c.id AND a.category_id IN(${prefer.map(()=>'?').join(',')})) THEN 35 ELSE 0 END`:'0'} + ${countries.length?`CASE WHEN json_extract(s.normalized_json,'$.country') IN(${countries.map(()=>'?').join(',')}) THEN 5 ELSE 0 END`:'0'}) DESC,`:'';
    // The copy shown may carry no rating where another copy of the title does (the rankings read them all).
    const [items, count] = await Promise.all([
      db.getAllAsync<CanonicalCard>(`SELECT s.legacy_id AS id,c.id AS canonicalId,c.title AS name,m.poster_url AS posterUrl,m.backdrop_url AS backdropUrl,c.release_year AS year,m.plot,s.available,
        (SELECT GROUP_CONCAT(DISTINCT a.category_id) FROM canonical_assignments a WHERE a.canonical_id=c.id) AS genre,COALESCE(NULLIF(m.rating,0),(SELECT MAX(other.rating) FROM aggregation_sources copy JOIN ${table} other ON other.id=copy.legacy_id WHERE copy.canonical_id=c.id AND copy.legacy_kind='${kind}' AND other.rating>0 AND other.rating<${MAX_PLAUSIBLE_RATING}),m.rating) AS rating,(SELECT COUNT(*) FROM aggregation_sources variants WHERE variants.canonical_id=c.id AND variants.available=1) AS sourceCount,c.status AS identificationStatus ${base}
        ORDER BY ${ranked?.length?'instr(?,char(31)||c.id||char(31)),':''}${order}${filter.sort === 'rating' ? 'm.rating IS NULL,m.rating DESC,c.release_year DESC,' : filter.sort === 'added' ? 'm.added_at IS NULL,m.added_at DESC,' : recent || filter.pool ? 'c.release_year DESC,c.updated_at DESC,' : ''}c.search_key,c.id LIMIT ? OFFSET ?`, ...bindings,...orderParams, Math.min(200, Math.max(1, limit)), Math.max(0, offset)),
      // Counting a whole catalog reads every identity: only pages that show the total pay for it.
      !withTotal ? null : db.getFirstAsync<{ total: number }>(`SELECT COUNT(*) AS total FROM canonical_contents c LEFT JOIN canonical_user_state u ON u.canonical_id=c.id ${where} AND EXISTS(SELECT 1 FROM aggregation_sources s WHERE s.canonical_id=c.id AND ${sourceConditions.join(' AND ')})`, ...params,...sourceParams),
    ]);
    return { items, total: count?.total ?? 0 };
  }
  /**
   * Rows of the Movies or Series screen. A snapshot of another revision is shown at once while the rows
   * are built again (seconds on a large catalog): the screen hears `subscribeOverviewRebuilt` when they are.
   */
  async catalogOverview(kind: 'movie' | 'series', language: AppLanguage, contentLanguage: string | null = null, { background = false } = {}): Promise<CatalogOverview> {
    const db = await getDatabase();
    const clock=await db.getFirstAsync<{value:number}>('SELECT value FROM aggregation_presentation_clock WHERE id=1');
    const cacheKey=`canonical-overview:2:${kind}:${language}:${contentLanguage ?? ''}:${catalogParental.allowed()}`;
    // "Added this week" moves with the days, not only with the catalog.
    const version=`${aggregationRules.version}:${clock?.value??0}:${new Date().toISOString().slice(0, 10)}`;
    let stale: CatalogOverview | null = null;
    try{const cached=await db.getFirstAsync<{payload:string;revision:string}>('SELECT payload,revision FROM catalog_snapshots WHERE cache_key=?',cacheKey);if(cached){const parsed=JSON.parse(cached.payload) as CatalogOverview;if(Array.isArray(parsed.groups)&&Array.isArray(parsed.platforms)&&Array.isArray(parsed.recent)&&Number.isFinite(parsed.total)){if(cached.revision===version)return parsed;stale=parsed;}}}catch{/* Disposable cache only. */}
    let build = overviewBuilds.get(cacheKey);
    if (!build) {
      // Behind rows already shown, the rebuild lets the screen's own reads go first: started at once,
      // it held them about 2 s on a TV emulator (the same disk).
      const start = stale ? new Promise<void>((resolve) => setTimeout(resolve, STALE_REBUILD_DELAY_MS)) : Promise.resolve();
      const run = () => this.buildCatalogOverview(kind, language, contentLanguage, cacheKey, version);
      // A screen waiting on an empty page goes before the background work (the ranking of a new catalog
      // held it 9 s on a TV emulator); a rebuild behind rows already shown, or ahead of any screen, does not.
      build = start.then(() => stale || background ? run() : foregroundWork(run)).finally(() => overviewBuilds.delete(cacheKey));
      overviewBuilds.set(cacheKey, build);
      if (stale) void build.then(() => { for (const listener of overviewListeners) listener(); }, () => undefined);
    }
    return stale ?? build;
  }
  private async buildCatalogOverview(kind: 'movie' | 'series', language: AppLanguage, contentLanguage: string | null, cacheKey: string, version: string): Promise<CatalogOverview> {
    const db = await getDatabase();
    const startedAt = Date.now();
    const labelled = await db.getAllAsync<{ id: string; fr: string; en: string; count: number; axis: string }>(`SELECT COALESCE(category.merged_into,category.id) AS id,
      target.label_fr AS fr,target.label_en AS en,COUNT(DISTINCT c.id) AS count,target.axis AS axis
      FROM canonical_assignments a JOIN canonical_contents c ON c.id=a.canonical_id
      JOIN canonical_categories category ON category.id=a.category_id JOIN canonical_categories target ON target.id=COALESCE(category.merged_into,category.id)
      WHERE c.kind=? AND ${catalogParental.allowed()?'1=1':'c.adult=0'} AND category.hidden=0 AND target.hidden=0
      AND NOT EXISTS(SELECT 1 FROM canonical_overrides o WHERE o.canonical_id=c.id AND json_extract(o.value_json,'$.hidden')=1)
      AND EXISTS(SELECT 1 FROM aggregation_sources s WHERE s.canonical_id=c.id AND s.available=1)
      GROUP BY COALESCE(category.merged_into,category.id) ORDER BY COALESCE(category.merged_into,category.id)='other',count DESC,id LIMIT 64`, kind);
    const all = labelled.map(({ fr, en, ...category }) => ({ ...category, name: localize(language, fr, en) }));
    // Streaming-platform collections (`platform:netflix`) are shown apart from genres and themes.
    const categories = all.filter(category => category.axis !== 'platform').slice(0, 32).map(({ axis: _axis, ...category }) => category);
    const platforms = all.filter(category => category.axis === 'platform' && category.count >= 3).slice(0, 12).map(({ axis: _axis, ...category }) => ({ ...category, categoryIds: [category.id], preview: [] }));
    const groups = [];
    for (const category of categories) groups.push({ ...category, categoryIds: [category.id], preview: (await this.catalogPage(kind, { categoryId: category.id, categorySize: category.count }, 0, 12, false)).items });
    perfMark('overview-groups', startedAt, { groups: groups.length }, 'vod');
    const recent = await this.catalogPage(kind, { recent: true }, 0, 18);
    const highlights = await this.highlights(kind, contentLanguage);
    const result={ total: recent.total, groups, collections: groups, platforms, recent: recent.items, ...highlights, themes: categories.map(c => ({ ...c, categoryIds: [c.id] })), countries: [] };
    perfMark('overview', startedAt, { groups: groups.length, added: highlights.added.items.length, rated: highlights.topRated.length, language: highlights.inLanguage?.items.length ?? 0 }, 'vod');
    // Saved even when the catalog moved on meanwhile: under the version it was built for, the next visit
    // shows it at once and builds it again behind it, rather than waiting on an empty page again.
    await db.runAsync('INSERT INTO catalog_snapshots(cache_key,revision,payload) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET revision=excluded.revision,payload=excluded.payload',cacheKey,version,JSON.stringify(result)).catch(()=>undefined);
    return result;
  }
  /**
   * The rows a viewer looks for first: what the provider added lately (this week, else this month),
   * the best rated of the last ten years, and the latest in the viewer's language.
   */
  private async highlights(kind: 'movie' | 'series', contentLanguage: string | null) {
    await ensureCatalogIndexes();
    const db = await getDatabase();
    const own = kind === 'movie' ? 'movies' : 'series';
    const now = Date.now();
    const pick = async (where: string, order: string, ...params: (string | number)[]) => {
      // From the titles' indexes (date added, rating) to their sources, never the other way round.
      const rows = await db.getAllAsync<{ id: string }>(`SELECT s.canonical_id AS id FROM ${own} m CROSS JOIN aggregation_sources s ON s.legacy_kind=? AND s.legacy_id=m.id AND s.available=1
        WHERE ${where} ORDER BY ${order} LIMIT 120`, kind, ...params);
      const ids = [...new Set(rows.map(row => row.id))].slice(0, 40);
      return ids.length ? (await this.catalogPage(kind, { canonicalIds: ids }, 0, 18, false)).items : [];
    };
    // A date to come is a provider's mistake, not the latest addition.
    const added = (days: number) => pick('m.added_at>=? AND m.added_at<=?', 'm.added_at DESC', new Date(now - days * DAY_MS).toISOString(), new Date(now + DAY_MS).toISOString());
    let mark = Date.now();
    let addedDays = 7, addedItems = await added(7);
    if (addedItems.length < 6) { addedDays = 30; addedItems = await added(30); }
    perfMark('overview-added', mark, { items: addedItems.length }, 'vod'); mark = Date.now();
    const topRated = (await this.catalogPage(kind, { sort: 'rating', minRating: 7.5, minYear: new Date(now).getFullYear() - 10 }, 0, 18, false)).items;
    perfMark('overview-rated', mark, { items: topRated.length }, 'vod'); mark = Date.now();
    const inLanguage = contentLanguage ? { language: contentLanguage, items: (await this.catalogPage(kind, { language: contentLanguage, recent: true }, 0, 18, false)).items } : null;
    perfMark('overview-language', mark, { items: inLanguage?.items.length ?? 0 }, 'vod');
    return { added: { days: addedDays, items: addedItems }, topRated, inLanguage };
  }
  async ensure(): Promise<AggregationMetrics> {
    if (pending) { again = true; return pending; }
    catalogOrganizing.set(true);
    pending = (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const startedAt = Date.now(), metrics = await this.rebuild();
          if (metrics.processed) {
            perfMark('aggregation', startedAt, { processed: metrics.processed, unchanged: metrics.unchanged, proposed: metrics.proposed, ...metrics.stages });
            void this.prebuildOverviews();
          }
          // Within the pass: a rebuild of the word index never runs beside a pass that changes identities
          // (it would start over at each batch).
          await this.indexSearch();
          return metrics;
        }
        catch (error) { if (!(error instanceof Error) || error.message !== 'Catalog changed during aggregation' || attempt === 2) throw error; }
      }
      throw new Error('Catalog changed during aggregation');
    })().catch(async error => {
      const db = await getDatabase();
      await db.runAsync(`UPDATE aggregation_jobs SET status='error' WHERE id=1`).catch(() => undefined);
      throw error;
    }).finally(() => {
      pending = null;
      // A pass with nothing new to take in returns at once.
      if (again) { again = false; void this.ensure().catch(() => undefined); }
      else catalogOrganizing.set(false);
    });
    return pending;
  }
  /**
   * The rows of the Movies and Series screens, built as soon as a new catalog is ranked: the first visit
   * finds them ready instead of waiting on « Chargement du catalogue… » (14 s on a TV emulator).
   */
  private async prebuildOverviews() {
    const language = getAppLanguage();
    const contentLanguage = preferences.getPreferredLanguages()[0] ?? language;
    for (const kind of ['movie', 'series'] as const) await this.catalogOverview(kind, language, contentLanguage, { background: true }).catch(() => undefined);
  }
  /** Word index rebuilt when it waits for one (a catalog aggregated before it existed, or after a large pass). */
  private indexSearch() {
    indexing ??= (async () => {
      const db = await getDatabase(), writer = batchWriter(db);
      const startedAt = Date.now();
      try {
        const build = await buildSearchIndex(db, task => writer.transaction(task), pause);
        const titles = await buildProgrammeIndex(db, task => writer.transaction(task));
        if (build || titles) perfMark('searchIndex', startedAt, { ...build ?? { identities: 0 }, titles });
      } finally { await writer.close(); }
    })().catch(() => undefined).finally(() => { indexing = null; });
    return indexing;
  }
  private async rebuild() {
    const db = await getDatabase(), writer = batchWriter(db);
    try { return await this.rebuildBatches(db, writer); } finally { await writer.close(); }
  }
  private async rebuildBatches(db: DB, writer: ReturnType<typeof batchWriter>) {
    const current = `${aggregationRules.version}:${CHANNEL_DIRECTORY_VERSION}:${await revision(db)}`;
    const job = await db.getFirstAsync<{ revision: string; status: string; cursor: string; has_index?: number }>('SELECT * FROM aggregation_jobs WHERE id=1');
    if (current === lastRevision && job?.status === 'ready') return lastMetrics;
    if (job?.revision === current && job.status === 'ready') { lastRevision = current; return { ...lastMetrics, complete: true }; }
    const metrics = emptyMetrics(), started = Date.now(), preferredLanguage = getAppLanguage();
    const legacyCorrections = liveCatalogPreferences.read();
    let cursor = job?.revision === current && job.status === 'running' ? job.cursor : '';
    const firstPass = !job?.has_index;
    if (firstPass) for (const [name] of PRESENTATION_INDEXES) await db.execAsync(`DROP INDEX IF EXISTS ${name}`);
    for (const category of aggregationRules.categories) await db.runAsync(`INSERT INTO canonical_categories(id,label_fr,label_en,axis,hidden) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING`, category.id, category.fr, category.en, category.axis, category.axis === 'system' ? 1 : 0);
    await db.runAsync(`UPDATE aggregation_jobs SET revision=?,cursor=?,status='running' WHERE id=1`, current, cursor);
    let expectedRevision = await revision(db);
    // Sources only become unavailable when provider rows are deleted, which moves the revision and
    // restarts the rebuild; batches only make sources available again. So when none is unavailable
    // now (a first import), no copy can be one at a new address. Read from the narrow canonical index.
    const anyUnavailable = Boolean(await db.getFirstAsync('SELECT 1 AS found FROM aggregation_sources INDEXED BY aggregation_by_canonical WHERE available=0 LIMIT 1'));
    const searchDeferral = await deferredSearchIndex(db);
    const passGenres = new PassGenres();
    let searchMarked = false;
    const core = await writer.aggregation();
    // Android: the core reads, normalizes, identifies and writes each page (`core/src/aggregate.rs`, the
    // port of the loop below, checked row for row by `scripts/verify-core-xtream.cjs`). The checks of the
    // catalog revision, the word index, the clocks and the cursor stay here, in the same transaction.
    if (core) {
      await core.start(JSON.stringify({ rules: aggregationRules, directoryVersion: CHANNEL_DIRECTORY_VERSION, directory: channelDirectoryEntries(),
        corrections: legacyCorrections, preferredLanguage, anyUnavailable, payloadFields: NORMALIZE_PAYLOAD_FIELDS, batch: AGGREGATION_BATCH, epoch: preferredCopies }));
      while (true) {
        const batchRevision = await revision(db);
        if (batchRevision !== expectedRevision) throw new Error('Catalog changed during aggregation');
        // Outside the write queue: a page of unchanged sources then waits behind no other write.
        const prepared = JSON.parse(await core.prepare(cursor)) as CoreBatch;
        for (const [stage, duration] of Object.entries(prepared.stages)) metrics.stages[stage] = (metrics.stages[stage] ?? 0) + duration;
        if (!prepared.rows) break;
        if (prepared.skipped) {
          metrics.unchanged += prepared.unchanged;
          if (searchDeferral && !searchMarked) {
            await writer.transaction(async tx => {
              if (await revision(tx) !== batchRevision) throw new Error('Catalog changed during aggregation');
              await markSearchIndexStale(tx, searchDeferral === 'readable');
            });
            searchMarked = true;
          }
          cursor = prepared.lastPageKey;
          const skippedAt = Date.now();
          await pause();
          metrics.stages.yield = (metrics.stages.yield ?? 0) + Date.now() - skippedAt;
          continue;
        }
        const written: CoreBatch[] = [];
        let finished = false, pageCursor = cursor;
        const indexAt = Date.now();
        let bodyAt = 0, bodyDone = 0;
        await writer.transaction(async tx => {
          written.length = 0; finished = false; pageCursor = cursor;
          bodyAt = Date.now();
          if (await revision(tx) !== batchRevision) {
            await tx.runAsync("UPDATE aggregation_jobs SET cursor='',status='pending' WHERE id=1");
            throw new Error('Catalog changed during aggregation');
          }
          // Presentation triggers are muted for this transaction; the clocks move once at the end.
          await tx.runAsync('UPDATE aggregation_bulk SET active=1 WHERE id=1');
          const preferences = liveCatalogPreferences.revision();
          let page: CoreBatch = prepared, restoredAny = false, channelsChanged = false;
          for (;;) {
            if (page.skipped) {
              metrics.unchanged += page.unchanged;
              if (searchDeferral && !searchMarked) { await markSearchIndexStale(tx, searchDeferral === 'readable'); searchMarked = true; }
            } else {
              const batch = JSON.parse(await tx.aggregateBatch!(pageCursor, preferredCopies)) as CoreBatch;
              const termsAt = Date.now();
              if (searchDeferral) await markSearchIndexStale(tx, searchDeferral === 'readable');
              else await refreshSearchTerms(tx, new Set(batch.searchIds));
              metrics.stages.searchTerms = (metrics.stages.searchTerms ?? 0) + Date.now() - termsAt;
              const restored = anyUnavailable && batch.sourceIds.length ? await tx.runAsync(`UPDATE aggregation_sources SET available=1 WHERE available=0 AND id IN(${batch.sourceIds.map(() => '?').join(',')})`, ...batch.sourceIds) : { changes: 0 };
              restoredAny ||= restored.changes > 0;
              channelsChanged ||= batch.channelsChanged || (batch.channels && restored.changes > 0);
              written.push(batch);
            }
            pageCursor = page.lastPageKey;
            // Another write waiting (the guide's 75 transactions, a position to resume) goes first, as before.
            if (written.length >= AGGREGATION_TRANSACTION_PAGES || Date.now() - bodyAt >= AGGREGATION_TRANSACTION_MS || waitingDatabaseWrites() > 0) break;
            // Nothing else writes during this transaction; only the viewer's live preferences can move.
            if (liveCatalogPreferences.revision() !== preferences) break;
            // Read inside the transaction, after the page just written, as the next transaction would.
            const following = JSON.parse(await core.prepare(pageCursor)) as CoreBatch;
            for (const [stage, duration] of Object.entries(following.stages)) metrics.stages[stage] = (metrics.stages[stage] ?? 0) + duration;
            if (!following.rows) { finished = true; break; }
            page = following;
          }
          const closeAt = Date.now();
          await tx.runAsync('UPDATE aggregation_bulk SET active=0 WHERE id=1');
          if (written.some(batch => batch.processed > 0) || restoredAny) await tx.runAsync('UPDATE aggregation_presentation_clock SET value=value+1');
          if (channelsChanged) await tx.runAsync('UPDATE live_presentation_clock SET value=value+1 WHERE id=1');
          await tx.runAsync('UPDATE aggregation_jobs SET cursor=? WHERE id=1', pageCursor);
          expectedRevision = await revision(tx);
          metrics.stages.batchClose = (metrics.stages.batchClose ?? 0) + Date.now() - closeAt;
          bodyDone = Date.now();
        });
        const indexed = Date.now();
        if (!written.length) throw new Error('Classification batch not written');
        for (const batch of written) addCoreBatch(metrics, batch);
        metrics.stages.indexation = (metrics.stages.indexation ?? 0) + indexed - indexAt;
        metrics.stages.queue = (metrics.stages.queue ?? 0) + bodyAt - indexAt;
        metrics.stages.commit = (metrics.stages.commit ?? 0) + indexed - bodyDone;
        cursor = pageCursor;
        if (finished) break;
        const yieldAt = Date.now();
        await pause();
        metrics.stages.yield = (metrics.stages.yield ?? 0) + Date.now() - yieldAt;
      }
    }
    // Reads, parsing and worker normalization of a page: pure with respect to the batch being
    // written, so the next page is prepared while the current one is persisted.
    const prepare = async (from: string) => {
      const batchRevision = await revision(db);
      const readAt = Date.now();
      const rows = await page(db, from, AGGREGATION_BATCH);
      metrics.stages.ingestion = (metrics.stages.ingestion ?? 0) + Date.now() - readAt;
      const parseAt = Date.now();
      const raws = rows.map(rawContent);
      // What normalization reads: the source's own fields and, from the provider's record, only the
      // payload fields it uses. The same object goes to the worker and, hashed, into raw_hash, so a
      // source is unchanged exactly when its normalization input is (plus rules, directory, correction).
      // The rest of the provider's record (artwork, trailers, ids) stays in aggregation_payloads only.
      const inputs = raws.map(normalizationInput);
      const rawJsons=inputs.map(input=>JSON.stringify(input));
      const versions=`${JSON.stringify(aggregationRules.version)},${JSON.stringify(CHANNEL_DIRECTORY_VERSION)}`;
      const corrections=raws.map(raw=>JSON.stringify(raw.legacyKind==='channel'?legacyCorrections[correctionKey(raw.playlistId,raw.legacyId)]??null:null));
      const fingerprints=corrections.map(correction=>`[${versions},${correction}]`);
      const rawHashes=rawJsons.map(contentHash);
      const previousRows=raws.length?await db.getAllAsync<{id:string;canonical_id:string;fingerprint:string;raw_hash:number|null}>(`SELECT id,canonical_id,fingerprint,raw_hash FROM aggregation_sources WHERE id IN(${raws.map(()=>'?').join(',')})`,...raws.map(raw=>raw.sourceId)):[];
      const previousById=new Map(previousRows.map(row=>[row.id,row]));
      const unchanged=raws.map((raw,i)=>{
        const previous=previousById.get(raw.sourceId);
        if (!previous) return false;
        return sameSource(previous, raw.legacyKind, rawHashes[i]!, corrections[i]!, aggregationRules.version, CHANNEL_DIRECTORY_VERSION);
      });
      const changed=inputs.filter((_,i)=>!unchanged[i]);
      metrics.stages.parsing = (metrics.stages.parsing ?? 0) + Date.now() - parseAt;
      const normalizationAt = Date.now();
      const processed = changed.length?await normalizeOffThread(changed, aggregationRules):{contents:[],stages:{normalization:0,classification:0}};
      const values = new Map(changed.map((raw,i)=>[raw.sourceId,processed.contents[i]!]));
      metrics.stages.workerRoundTrip = (metrics.stages.workerRoundTrip ?? 0) + Date.now() - normalizationAt;
      for (const [stage, duration] of Object.entries(processed.stages)) metrics.stages[stage] = (metrics.stages[stage] ?? 0) + duration;
      return { batchRevision, rows, raws, rawHashes, fingerprints, previousById, unchanged, values };
    };
    let next = core ? null : prepare(cursor);
    while (next) {
      const waitAt = Date.now();
      let prepared = await next;
      // A page prepared during the previous write may predate it: prepare again if that write
      // moved the revision. A change made elsewhere still aborts, as before.
      if (prepared.batchRevision !== expectedRevision) { prepared = await prepare(cursor); metrics.stages.prepareRetries = (metrics.stages.prepareRetries ?? 0) + 1; }
      metrics.stages.waitPrepared = (metrics.stages.waitPrepared ?? 0) + Date.now() - waitAt;
      const { batchRevision, rows, raws, rawHashes, fingerprints, previousById, unchanged, values } = prepared;
      if (batchRevision !== expectedRevision) throw new Error('Catalog changed during aggregation');
      if (!rows.length) break;
      next = prepare(rows.at(-1)!.page_key);
      // Settled later by `await next`; a write failure must not leave it unhandled meanwhile.
      next.catch(() => undefined);
      // A page of unchanged sources writes nothing when none can be restored: no transaction (the 80 pages
      // of channels a first import's earlier pass already classified waited 0.9 s each behind the guide).
      // Its cursor is saved with the next written page; an interrupted pass reads it again.
      if (!anyUnavailable && unchanged.every(Boolean)) {
        metrics.unchanged += raws.length;
        // Marked as a written page does it: only while the catalog has not changed, else the pass starts again.
        if (searchDeferral && !searchMarked) {
          await writer.transaction(async tx => {
            if (await revision(tx) !== batchRevision) throw new Error('Catalog changed during aggregation');
            await markSearchIndexStale(tx, searchDeferral === 'readable');
          });
          searchMarked = true;
        }
        cursor = rows.at(-1)!.page_key;
        const skippedAt = Date.now();
        await pause();
        metrics.stages.yield = (metrics.stages.yield ?? 0) + Date.now() - skippedAt;
        continue;
      }
      const persist = async (tx: DB) => {
        if (await revision(tx) !== batchRevision) {
          await tx.runAsync("UPDATE aggregation_jobs SET cursor='',status='pending' WHERE id=1");
          throw new Error('Catalog changed during aggregation');
        }
        // Presentation triggers are muted for this transaction; the clock moves once at the end.
        await tx.runAsync('UPDATE aggregation_bulk SET active=1 WHERE id=1');
        const processedBefore = metrics.processed;
        // One read per batch instead of one per row. Overrides bump the aggregation
        // revision (checked above) and rebuild never verifies identities itself.
        const lookupAt = Date.now();
        const verified = new Set((await tx.getAllAsync<{ id: string }>("SELECT id FROM canonical_contents WHERE status='verified'")).map(r => r.id));
        const overrides = new Map((await tx.getAllAsync<{ canonical_id: string; value_json: string }>('SELECT canonical_id,value_json FROM canonical_overrides')).map(r => [r.canonical_id, r.value_json]));
        // Includes the ids M3U entries materialize to, so progress is copied only when it exists.
        // Only changed rows read it.
        const progressIds = raws.flatMap((raw, i) => unchanged[i] ? [] : [raw.legacyId, ...raw.legacyKind === 'channel' ? ['movie', 'series', 'episode'].map(kind => `m3u-${kind}:${raw.legacyId}`) : []]);
        const progressKeys = new Set(progressIds.length ? (await tx.getAllAsync<{ media_id: string; media_kind: string }>(`SELECT media_id,media_kind FROM watch_progress WHERE media_id IN(${progressIds.map(()=>'?').join(',')})`, ...progressIds)).map(r => `${r.media_kind}:${r.media_id}`) : []);
        metrics.stages.batchLookups = (metrics.stages.batchLookups ?? 0) + Date.now() - lookupAt;
        // Directory references are pure, so every identity lookup key is known before any
        // write: candidates and likely identities are read once for the whole batch.
        const referencesAt = Date.now();
        const references = new Map<string, ReturnType<typeof lookupChannel>>();
        const lookups: { kind: string; key: string; ref: string | null }[] = [], ids: string[] = [];
        for (let i = 0; i < raws.length; i++) {
          const raw = raws[i]!, previous = previousById.get(raw.sourceId);
          if (unchanged[i]) continue;
          const value=values.get(raw.sourceId)!;
          const reference = value.kind === 'live' ? lookupChannel(value.title) : null;
          references.set(raw.sourceId, reference);
          if (reference) {
            value.title = reference.name;
            value.key=reference.name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^\p{L}\p{N}+]+/gu,' ').trim().replace(/\s+/g,' ');
            value.edition=reference.id;
            if(!value.country&&reference.country){value.country=reference.country;value.metadata.country={value:reference.country,origin:'directory',confidence:90,verified:false};}
            value.metadata.directory={value:reference.id,origin:'directory',confidence:95,verified:false};
            value.genres = [reference.theme, ...value.genres.filter(g => g !== 'other' && g !== reference.theme)];
            value.metadata.title = { value: value.title, origin: 'directory', confidence: 95, verified: false };
          }
          // Group headers (`##### SPORTS #####`) without a guide id or a known channel, and empty
          // event slots, are kept as sources but only in hidden system categories.
          if (value.kind === 'live' && value.metadata.placeholder) value.genres = ['placeholder'];
          else if (value.kind === 'live' && value.metadata.separator && !reference && !raw.tvgId) value.genres = ['separator'];
          lookups.push({ kind: value.kind, key: value.key, ref: providerRef(value) });
          // A split identity is only looked up for a channel the user separated (below).
          const separate = raw.legacyKind === 'channel' && legacyCorrections[correctionKey(raw.playlistId, raw.legacyId)]?.separate;
          ids.push(`canonical:${raw.sourceId}`, ...separate ? [`canonical-split:${raw.sourceId}`] : [], ...previous ? [previous.canonical_id] : []);
        }
        const batch = new AggregationBatch(tx, metrics.stages, anyUnavailable, passGenres);
        const prefetchAt = Date.now();
        metrics.stages.references = (metrics.stages.references ?? 0) + prefetchAt - referencesAt;
        await batch.prefetch(lookups, ids);
        metrics.stages.prefetch = (metrics.stages.prefetch ?? 0) + Date.now() - prefetchAt;
        for (let i = 0; i < raws.length; i++) {
          const raw = raws[i]!, row = rows[i]!;
          let previous=previousById.get(raw.sourceId)??null;
          const previousCanonical = previous?.canonical_id ?? null;
          const fingerprint=fingerprints[i]!;
          if(unchanged[i]){metrics.unchanged++;continue;}
          const headAt=Date.now();
          const value=values.get(raw.sourceId)!;
          const reference = references.get(raw.sourceId) ?? null;
          const legacyCorrection = raw.legacyKind === 'channel' ? legacyCorrections[correctionKey(raw.playlistId, raw.legacyId)] : null;
          let parent: string | null = null;
          if (value.kind === 'episode') {
            parent = raw.parentId ? await batch.seriesSource(raw.playlistId, raw.parentId) : null;
            if (!parent) {
              const seriesTitle = value.seriesTitle ?? String(raw.payload.parentName ?? value.title);
              // M3U episodes only share a parent within this source and exact parsed title/year.
              const priorEpisode=previous?await batch.row(previous.canonical_id):null;
              const priorParent=priorEpisode?.parent_id?await batch.row(priorEpisode.parent_id):null;
              parent = priorParent&&(value.year===null||priorParent.release_year===null||value.year===priorParent.release_year)?priorParent.id:`canonical-series:${JSON.stringify([raw.playlistId, raw.category, seriesTitle, value.year])}`;
              const personalJson=overrides.get(parent);
              const personal=personalJson?JSON.parse(personalJson) as UserOverride:{};
              const parentValue={ ...value,metadata:{...value.metadata}, kind: 'series' as const, title:personal.title??seriesTitle,key:value.key, season: null, episode: null, episodeEnd: null,genres:personal.genres??value.genres,adult:personal.adult??value.adult };
              if(personal.title)parentValue.metadata.title={value:personal.title,origin:'user',confidence:100,verified:false};
              await batch.canonical(parent,parentValue,null,verified);
              batch.assign(parent,{type:'explicit',genres:parentValue.genres,origin:personal.genres?'user':'folder',confidence:personal.genres?100:60});
            }
          }
          let replacementId: string | null = null;
          // Identity this source already belongs to or merges into: its title may be kept below.
          let holder: CanonicalContent | null = null;
          if (previous) {
            const old = await batch.row(previous.canonical_id);
            const prior = old ? JSON.parse(old.metadata_json) as CanonicalContent : null;
            holder = prior;
            const compatible = prior && decideMatch(value, { ...prior, id: previous.canonical_id, parentId: old!.parent_id }, aggregationRules, { samePersistentSource: true }).apply;
            const hintConflict = prior?.tmdbHint && value.tmdbHint && prior.tmdbHint !== value.tmdbHint;
            if (!compatible || hintConflict) {
              replacementId = `canonical-replacement:${JSON.stringify([raw.sourceId,value.kind,value.year,value.season,value.episode,value.tmdbHint])}`;
              // A provider reusing an ID for a remake must not inherit the old viewing state.
              await tx.runAsync('DELETE FROM watch_progress WHERE media_id=? AND media_kind=?', raw.legacyId, raw.legacyKind);
              if (raw.legacyKind === 'movie' || raw.legacyKind === 'series') await tx.runAsync(`UPDATE ${raw.legacyKind === 'movie' ? 'movies' : 'series'} SET is_favorite=0 WHERE id=?`, raw.legacyId);
              row.is_favorite = 0;
              previous = null; holder = null;
            }
          }
          let canonicalId = replacementId ?? (legacyCorrection?.separate ? `canonical-split:${raw.sourceId}` : previous?.canonical_id ?? `canonical:${raw.sourceId}`);
          if (canonicalId !== previous?.canonical_id) holder = null;
          let decision: MatchDecision = previous?{level:'HIGH',score:100,apply:true,reasons:['persistent-source-link']}:{level:'LOW',score:0,apply:false,reasons:['new-source-identity']};
          const identityAt=Date.now();
          metrics.stages.loopHead=(metrics.stages.loopHead??0)+identityAt-headAt;
          const candidates = value.kind === 'episode' && parent && value.season !== null && value.episode !== null
            ? await batch.episodeCandidates(parent, value.season, value.episode, value.episodeEnd)
            : await batch.candidates(value.kind, value.key, value.year, providerRef(value));
          metrics.stages.identification=(metrics.stages.identification??0)+Date.now()-identityAt;
          const matchAt=Date.now();
          if (!previous && !replacementId && !legacyCorrection?.separate) for (const candidate of candidates) {
            if (value.kind === 'episode' && candidate.parent_id !== parent) continue;
            const content = { ...JSON.parse(candidate.metadata_json), id: candidate.id, parentId: candidate.parent_id } as CanonicalContent;
            const known = value.kind === 'live' && reference && (value.country||value.language);
            const equalGuide = raw.tvgId && content.metadata.epg?.value === raw.tvgId;
            const sameEpisodeCoordinates = value.kind === 'episode' && parent === candidate.parent_id && value.episode !== null && value.season !== null;
            const guideConflict=Boolean(raw.tvgId&&content.metadata.epg?.value&&!equalGuide);
            const sameDirectoryEdition=Boolean(known&&!guideConflict&&content.metadata.directory?.value===reference?.id&&(equalGuide||await batch.hasAvailableSource(candidate.id,raw.playlistId)));
            const movedEndpoint=value.kind==='movie'&&value.year!==null&&value.year===content.year&&raw.url?await batch.movedEndpoint(candidate.id,raw.playlistId,raw.url):false;
            const match = decideMatch(value, content, aggregationRules, { sameDirectoryEdition, sameEpisodeCoordinates,samePersistentSource:Boolean(movedEndpoint) });
            if(movedEndpoint&&match.apply)match.reasons=['unchanged-media-endpoint-title-year'];
            if (match.apply) { canonicalId = candidate.id; decision = match; holder = content; metrics.merged++; break; }
            if (match.level === 'MEDIUM') { decision = match; metrics.proposed++; }
          }
          metrics.stages.deduplication=(metrics.stages.deduplication??0)+Date.now()-matchAt;
          const overrideJson = overrides.get(canonicalId);
          const override = overrideJson ? JSON.parse(overrideJson) as UserOverride : legacyCorrection ? {
            title: legacyCorrection.name, genres: legacyCorrection.theme ? [legacyCorrection.theme] : undefined,
            language: legacyCorrection.language, country: legacyCorrection.country,
          } : null;
          if (override?.title) { value.title = override.title; value.key = override.title.normalize('NFKD').toLowerCase(); value.metadata.title = { value: value.title, origin: 'user', confidence: 100, verified: false }; }
          if (override?.genres) {value.genres = override.genres;value.metadata.categories={value:override.genres,origin:'user',confidence:100,verified:false};}
          if (override?.adult !== undefined) value.adult = override.adult;
          if (override?.language !== undefined) {value.language = override.language;value.metadata.language={value:override.language,origin:'user',confidence:100,verified:false};}
          if (override?.country !== undefined) {value.country = override.country;value.metadata.country={value:override.country,origin:'user',confidence:100,verified:false};}
          if (raw.tvgId) value.metadata.epg = { value: raw.tvgId, origin: 'provider', confidence: 90, verified: false };
          if (!previous && canonicalId === `canonical:${raw.sourceId}`) metrics.created++;
          if (!decision.apply || !previous) metrics.unresolved++;
          const serializeAt=Date.now();
          const canonicalValue = mergedValue(value, holder, preferredLanguage);
          await batch.canonical(canonicalId, canonicalValue, parent, verified);
          const tailAt=Date.now();
          metrics.stages.serialize=(metrics.stages.serialize??0)+tailAt-serializeAt;
          if (reference) batch.identify(canonicalId);
          // M3U episodes read and write series sources directly: apply pending writes first.
          if (raw.legacyKind === 'channel' && value.kind === 'episode') await batch.flush();
          const legacy = await materializeM3u(tx, raw, value, canonicalId, parent);
          // Its series source carries the episode's language and quality: the series' index words follow.
          if (raw.legacyKind === 'channel' && value.kind === 'episode' && parent) batch.searchIds.add(parent);
          // materializeM3u wrote the series source of its parent itself.
          if (raw.legacyKind === 'channel' && parent) passGenres.leave(parent);
          await batch.source([raw.sourceId, raw.playlistId, raw.legacyKind, raw.legacyId, legacy.kind, legacy.id, raw.providerId, canonicalId,
            '', '', rawHashes[i]!, raw.name, raw.url ?? null, value.country, value.quality, JSON.stringify(value.genres), JSON.stringify(decision), fingerprint, value.language], previousCanonical, value.genres);
          batch.assign(canonicalId, { type: 'delete', keepTmdb: !override?.genres });
          // Genres of every available source of this identity, read and written in one statement.
          if (override?.genres) batch.assign(canonicalId, { type: 'explicit', genres: override.genres, origin: 'user', confidence: raw.genre ? 90 : 60 });
          else batch.assign(canonicalId, { type: 'sources', origin: raw.genre ? 'provider' : 'folder', confidence: raw.genre ? 90 : 60 });
          if(!override?.genres&&value.metadata.enrichment?.verified)batch.assign(canonicalId,{type:'explicit',genres:verifiedGenreIds((value.metadata.enrichment.value as Record<string,unknown>)?.genres),origin:'tmdb',confidence:100});
          // MAX(existing,0) never changes a row, and rows without favorite/progress are never read.
          // The copy below reads watch_progress only: without a row it is a no-op.
          const progress = progressKeys.has(`${legacy.kind}:${legacy.id}`);
          if (row.is_favorite || progress) await batch.flush();
          if (row.is_favorite) await tx.runAsync(`INSERT INTO canonical_user_state(canonical_id,is_favorite) VALUES(?,?) ON CONFLICT(canonical_id) DO UPDATE SET is_favorite=MAX(canonical_user_state.is_favorite,excluded.is_favorite)`, canonicalId, row.is_favorite);
          if (progress) await tx.runAsync(`INSERT INTO canonical_user_state(canonical_id,position,duration,progress_updated_at)
            SELECT ?,position_seconds,duration_seconds,updated_at FROM watch_progress WHERE media_id=? AND media_kind=?
            ON CONFLICT(canonical_id) DO UPDATE SET
              position=CASE WHEN excluded.progress_updated_at>COALESCE(canonical_user_state.progress_updated_at,'') THEN excluded.position ELSE canonical_user_state.position END,
              duration=CASE WHEN excluded.progress_updated_at>COALESCE(canonical_user_state.progress_updated_at,'') THEN excluded.duration ELSE canonical_user_state.duration END,
              progress_updated_at=MAX(COALESCE(canonical_user_state.progress_updated_at,''),excluded.progress_updated_at)`, canonicalId, legacy.id, legacy.kind);
          metrics.stages.loopTail=(metrics.stages.loopTail??0)+Date.now()-tailAt;
          metrics.processed++;
        }
        await batch.flush();
        const termsAt = Date.now();
        // Rebuilt by `indexSearch` once the pass is over.
        if (searchDeferral) await markSearchIndexStale(tx, searchDeferral === 'readable');
        else await refreshSearchTerms(tx, batch.searchIds);
        metrics.stages.searchTerms = (metrics.stages.searchTerms ?? 0) + Date.now() - termsAt;
        const closeAt = Date.now();
        // Without any unavailable source when the pass started, none can be restored (see `anyUnavailable`).
        const restored = anyUnavailable ? await tx.runAsync(`UPDATE aggregation_sources SET available=1 WHERE available=0 AND id IN(${raws.map(()=>'?').join(',')})`,...raws.map(raw=>raw.sourceId)) : { changes: 0 };
        await tx.runAsync('UPDATE aggregation_bulk SET active=0 WHERE id=1');
        if (metrics.processed > processedBefore || restored.changes > 0) await tx.runAsync('UPDATE aggregation_presentation_clock SET value=value+1');
        // The live catalog keeps its snapshot while only movies and series change.
        if (raws.some((raw, i) => raw.legacyKind === 'channel' && (!unchanged[i] || restored.changes > 0))) await tx.runAsync('UPDATE live_presentation_clock SET value=value+1 WHERE id=1');
        await tx.runAsync('UPDATE aggregation_jobs SET cursor=? WHERE id=1', rows.at(-1)!.page_key);
        expectedRevision = await revision(tx);
        metrics.stages.batchClose = (metrics.stages.batchClose ?? 0) + Date.now() - closeAt;
      };
      const indexAt = Date.now();
      let bodyAt = 0, bodyDone = 0;
      await writer.transaction(async tx => { bodyAt = Date.now(); await persist(tx); bodyDone = Date.now(); });
      const indexed = Date.now();
      metrics.stages.indexation = (metrics.stages.indexation ?? 0) + indexed - indexAt;
      // Waits for the write queue and `BEGIN`, then `COMMIT`: neither is in the batch's own stages.
      metrics.stages.queue = (metrics.stages.queue ?? 0) + bodyAt - indexAt;
      metrics.stages.commit = (metrics.stages.commit ?? 0) + indexed - bodyDone;
      cursor = rows.at(-1)!.page_key;
      const yieldAt = Date.now();
      await pause();
      metrics.stages.yield = (metrics.stages.yield ?? 0) + Date.now() - yieldAt;
    }
    // Materializing M3U creates legacy VOD rows; stamp the actual resulting clock.
    if (await revision(db) !== expectedRevision) throw new Error('Catalog changed during aggregation');
    // Derived parents only remain available while at least one original episode remains.
    await db.runAsync(`UPDATE aggregation_sources SET available=CASE WHEN EXISTS(SELECT 1 FROM canonical_contents ep JOIN aggregation_sources original ON original.canonical_id=ep.id WHERE ep.parent_id=aggregation_sources.canonical_id AND original.playlist_id=aggregation_sources.playlist_id AND original.legacy_kind='episode' AND original.available=1) THEN 1 ELSE 0 END WHERE origin_kind='materialized-series'`);
    if (firstPass) for (const [name, columns] of PRESENTATION_INDEXES) await db.execAsync(`CREATE INDEX IF NOT EXISTS ${name} ON ${columns}`);
    const finishedRevision = `${aggregationRules.version}:${CHANNEL_DIRECTORY_VERSION}:${expectedRevision}`;
    await db.runAsync(`UPDATE aggregation_jobs SET revision=?,cursor='',status='ready',has_index=1 WHERE id=1`, finishedRevision);
    metrics.elapsedMs = Date.now() - started; metrics.complete = true;
    lastMetrics = metrics; lastRevision = finishedRevision;
    invalidateCatalogData();
    return metrics;
  }
  async sources(kind: string, legacyId: string) {
    const db = await getDatabase();
    return db.getAllAsync<{ id: string; canonicalId: string; playlistId: string; legacyKind: string; legacyId: string; sourceName: string; language: string | null; quality: string | null }>(`SELECT s.id,s.canonical_id AS canonicalId,s.playlist_id AS playlistId,s.legacy_kind AS legacyKind,s.legacy_id AS legacyId,p.name AS sourceName,
      s.language AS language,s.quality AS quality
      FROM aggregation_sources s JOIN playlists p ON p.id=s.playlist_id WHERE s.canonical_id=(SELECT canonical_id FROM aggregation_sources WHERE legacy_kind=? AND legacy_id=? LIMIT 1)
      AND s.available=1 ORDER BY s.priority DESC,s.language IS ? DESC,s.id`, kind, legacyId, getAppLanguage());
  }
  async mediaRows<T extends { id: string }>(kind: 'movie' | 'series', filter: Parameters<AggregationRepository['catalogPage']>[1], limit: number): Promise<T[]> {
    const cards = (await this.catalogPage(kind, filter, 0, limit, false)).items;
    if (!cards.length) return [];
    const db = await getDatabase();
    // CROSS JOIN keeps the listed rows first: without table statistics Android's SQLite may scan every source.
    const rows = await db.getAllAsync<T>(`SELECT m.*,c.id AS canonical_id,c.title AS display_name,c.release_year,COALESCE(u.is_favorite,0) AS is_favorite FROM ${kind === 'movie' ? 'movies' : 'series'} m
      CROSS JOIN aggregation_sources s ON s.legacy_kind=? AND s.legacy_id=m.id CROSS JOIN canonical_contents c ON c.id=s.canonical_id
      LEFT JOIN canonical_user_state u ON u.canonical_id=c.id WHERE m.id IN(${cards.map(() => '?').join(',')})`, kind, ...cards.map(c => c.id));
    const byId = new Map(rows.map(r => [r.id,r]));
    return cards.flatMap(c => byId.has(c.id) ? [byId.get(c.id)!] : []);
  }
  async channelRows<T>(filter:{favorites?:boolean;recent?:boolean;countries?:string[];languages?:string[];themes?:string[]}={},limit=24):Promise<T[]>{
    const db=await getDatabase();const conditions=[catalogParental.allowed()?'1=1':'c.adult=0',"NOT EXISTS(SELECT 1 FROM canonical_overrides o WHERE o.canonical_id=c.id AND json_extract(o.value_json,'$.hidden')=1)"];
    const personal:string[]=[],params:string[]=[],matching:string[]=[],matchingParams:string[]=[];
    for(const [field,values] of [['country',filter.countries],['language',filter.languages]] as const)if(values?.length){
      const list=values.map(()=>'?').join(',');
      personal.push(`EXISTS(SELECT 1 FROM aggregation_sources f WHERE f.canonical_id=c.id AND f.${field} IN(${list}))`);params.push(...values);
      matching.push(`SELECT f.canonical_id FROM aggregation_sources f WHERE f.legacy_kind='channel' AND f.${field} IN(${list})`);matchingParams.push(...values);
    }
    if(filter.themes?.length){const list=filter.themes.map(()=>'?').join(',');if(matching.length){matching.push(`SELECT a.canonical_id FROM canonical_assignments a WHERE a.category_id IN(${list})`);matchingParams.push(...filter.themes);}personal.push(`EXISTS(SELECT 1 FROM canonical_assignments a WHERE a.canonical_id=c.id AND a.category_id IN(${list}))`);params.push(...filter.themes);}
    if(personal.length)conditions.push(`(${personal.join(' OR ')})`);
    // The source choice below is costly: it only runs on a few candidates found through indexes.
    // Rows sort watched first, then by name, so the result is always within the watched channels
    // plus the first `limit` channels by name (per kind, read in index order and stopped early).
    // Themes are checked from indexes alone during that scan. Declared countries or languages are read
    // from each source's JSON: there the first matching channels by name are the candidates, since a
    // name-ordered scan of the catalog would read all of it when they are rare.
    const seeds=(column:string)=>`SELECT DISTINCT f.canonical_id FROM channels ch CROSS JOIN aggregation_sources f ON f.legacy_kind='channel' AND f.legacy_id=ch.id WHERE ch.${column}`;
    const playable="EXISTS(SELECT 1 FROM aggregation_sources pick WHERE pick.canonical_id=c.id AND pick.available=1 AND pick.legacy_kind='channel')";
    const byName=(kind:string)=>`SELECT id FROM (SELECT c.id FROM canonical_contents c WHERE c.kind='${kind}' AND ${[...conditions,playable].join(' AND ')} ORDER BY c.search_key,c.id LIMIT ?)`;
    const watched=seeds('last_watched_at IS NOT NULL');
    const [candidates,candidateParams]:[string,(string|number)[]]=filter.favorites?[seeds('is_favorite=1'),[]]:filter.recent?[watched,[]]
      :matching.length?[`${watched} UNION SELECT id FROM (SELECT c.id FROM (${matching.join(' UNION ')}) m CROSS JOIN canonical_contents c ON c.id=m.canonical_id WHERE c.kind IN('live','unresolved') AND ${[...conditions,playable].join(' AND ')} ORDER BY c.search_key,c.id LIMIT ?)`,[...matchingParams,...params,limit]]:[`${watched} UNION ${byName('live')} UNION ${byName('unresolved')}`,[...params,limit,...params,limit]];
    if(filter.favorites)conditions.push('EXISTS(SELECT 1 FROM aggregation_sources f JOIN channels ch ON ch.id=f.legacy_id WHERE f.canonical_id=c.id AND ch.is_favorite=1)');
    if(filter.recent)conditions.push('EXISTS(SELECT 1 FROM aggregation_sources f JOIN channels ch ON ch.id=f.legacy_id WHERE f.canonical_id=c.id AND ch.last_watched_at IS NOT NULL)');
    return db.getAllAsync<T>(`WITH candidates(id) AS (${candidates})
      SELECT ch.*,c.title AS display_name,
      EXISTS(SELECT 1 FROM aggregation_sources f JOIN channels alt ON alt.id=f.legacy_id WHERE f.canonical_id=c.id AND alt.is_favorite=1) AS is_favorite
      FROM candidates k CROSS JOIN canonical_contents c ON c.id=k.id JOIN aggregation_sources s ON s.id=(SELECT pick.id FROM aggregation_sources pick JOIN channels playable ON playable.id=pick.legacy_id WHERE pick.canonical_id=c.id AND pick.available=1 AND pick.legacy_kind='channel' ORDER BY pick.priority DESC,playable.is_favorite DESC,COALESCE(playable.last_watched_at,'') DESC,pick.id LIMIT 1)
      JOIN channels ch ON ch.id=s.legacy_id WHERE c.kind IN('live','unresolved') AND ${conditions.join(' AND ')} ORDER BY COALESCE(ch.last_watched_at,'') DESC,c.search_key,c.id LIMIT ?`,...candidateParams,...params,limit);
  }
  async episodes(seriesId: string) {
    const rows = await this.aggregatedEpisodes(seriesId);
    return rows.length ? rows : this.unclassifiedEpisodes(seriesId);
  }
  /**
   * Episodes just downloaded, before the catalog's next classification takes them in: read as the source
   * listed them, so a series opened for the first time (or downloaded again) shows its episodes at once.
   * Episodes the classification holds as available are never read here, nor those it found adult.
   */
  private async unclassifiedEpisodes(seriesId: string) {
    const db = await getDatabase();
    const parental = catalogParental.allowed() ? '1=1' : `${legacyCatalogVisibility('s', 'series')}
      AND NOT EXISTS(SELECT 1 FROM aggregation_payloads raw WHERE raw.kind='episode' AND raw.legacy_id=ep.id AND json_extract(raw.payload,'$.is_adult') IN(1,'1'))
      AND NOT EXISTS(SELECT 1 FROM aggregation_sources ss JOIN canonical_contents sc ON sc.id=ss.canonical_id WHERE ss.legacy_kind='series' AND ss.legacy_id=s.id AND sc.adult=1)
      AND NOT EXISTS(SELECT 1 FROM aggregation_sources es JOIN canonical_contents ec ON ec.id=es.canonical_id WHERE es.legacy_kind='episode' AND es.legacy_id=ep.id AND ec.adult=1)`;
    return db.getAllAsync<EpisodeRow>(`SELECT ep.id,COALESCE(ep.season_number,-1) AS season_number,COALESCE(ep.episode_number,-1) AS episode_number,
      COALESCE(NULLIF(ep.display_name,''),ep.name) AS name,ep.duration_seconds
      FROM episodes ep JOIN series s ON s.id=ep.series_id
      WHERE ep.series_id=? AND NOT EXISTS(SELECT 1 FROM aggregation_sources a WHERE a.legacy_kind='episode' AND a.legacy_id=ep.id AND a.available=1) AND ${parental}
      ORDER BY season_number<0,season_number,episode_number<0,episode_number,name`, seriesId);
  }
  private async aggregatedEpisodes(seriesId: string) {
    const db = await getDatabase();
    return db.getAllAsync<EpisodeRow>(`WITH ranked AS (
      SELECT s.legacy_id,c.title,COALESCE(c.season_number,-1) AS season,COALESCE(c.episode_number,-1) AS episode,
        ROW_NUMBER() OVER(PARTITION BY c.id ORDER BY ${ofSeries('s')} IS ? DESC,s.priority DESC,${inAppLanguage('s')} DESC,s.id) AS n
      FROM canonical_contents c JOIN aggregation_sources s ON s.canonical_id=c.id AND s.available=1 AND s.legacy_kind='episode'
      WHERE c.parent_id=(SELECT canonical_id FROM aggregation_sources WHERE legacy_kind='series' AND legacy_id=? LIMIT 1)
      AND ${catalogParental.allowed() ? '1=1' : 'c.adult=0'}
    ) SELECT e.id,r.season AS season_number,r.episode AS episode_number,r.title AS name,e.duration_seconds
      FROM ranked r JOIN episodes e ON e.id=r.legacy_id WHERE r.n=1 ORDER BY r.season<0,r.season,r.episode<0,r.episode,r.title`, seriesId, seriesId);
  }
  async resumeSeries(seriesId: string) {
    const db = await getDatabase();
    return db.getFirstAsync<{ id: string; position_seconds: number }>(`SELECT s.legacy_id AS id,u.position AS position_seconds
      FROM canonical_contents c JOIN canonical_user_state u ON u.canonical_id=c.id JOIN aggregation_sources s ON s.canonical_id=c.id AND s.available=1
      WHERE c.parent_id=(SELECT canonical_id FROM aggregation_sources WHERE legacy_kind='series' AND legacy_id=? LIMIT 1)
      AND u.position IS NOT NULL AND u.duration>0 ORDER BY u.progress_updated_at DESC,${ofSeries('s')} IS ? DESC,${watchedCopy('s')} DESC,s.priority DESC,${inAppLanguage('s')} DESC,s.id LIMIT 1`, seriesId, seriesId);
  }
  async nextEpisode(episodeId: string) {
    const db = await getDatabase();
    return db.getFirstAsync<{ id: string; name: string }>(`SELECT s.legacy_id AS id,c.title AS name FROM canonical_contents c
      JOIN aggregation_sources s ON s.canonical_id=c.id AND s.available=1 AND s.legacy_kind='episode'
      JOIN canonical_contents current ON current.id=(SELECT canonical_id FROM aggregation_sources WHERE legacy_kind='episode' AND legacy_id=? LIMIT 1)
      WHERE c.parent_id=current.parent_id AND current.season_number>=0 AND current.episode_number>0
      AND c.season_number>=0 AND c.episode_number>0
      AND (c.season_number>current.season_number OR (c.season_number=current.season_number AND c.episode_number>COALESCE(current.episode_end,current.episode_number)))
      AND ${catalogParental.allowed() ? '1=1' : 'c.adult=0'}
      ORDER BY c.season_number,c.episode_number,${ofSeries('s')} IS (SELECT series_id FROM episodes WHERE id=?) DESC,s.priority DESC,${inAppLanguage('s')} DESC,s.id LIMIT 1`, episodeId, episodeId);
  }
  async toolsData(kind: 'movie' | 'series', language: AppLanguage) {
    const db = await getDatabase();
    const fieldValues = (field: string) => db.getAllAsync<{ value: string }>(`SELECT DISTINCT s.${field} AS value FROM aggregation_sources s JOIN canonical_contents c ON c.id=s.canonical_id WHERE c.kind=? AND s.available=1 AND value IS NOT NULL ORDER BY value`, kind);
    const [categories, years, countries, languages, qualities, sources, job] = await Promise.all([
      db.getAllAsync<{ id: string; fr: string; en: string; hidden: number; mergedInto: string | null }>(`SELECT id,label_fr AS fr,label_en AS en,hidden,merged_into AS mergedInto FROM canonical_categories WHERE axis IN('genre','custom') OR id='other'`)
        .then((rows) => rows.map(({ fr, en, ...category }) => ({ ...category, name: localize(language, fr, en) })).sort((left, right) => left.name.localeCompare(right.name))),
      db.getAllAsync<{ value: number }>('SELECT DISTINCT release_year AS value FROM canonical_contents WHERE kind=? AND release_year IS NOT NULL ORDER BY value DESC', kind),
      fieldValues('country'), fieldValues('language'), fieldValues('quality'),
      db.getAllAsync<{ id: string; name: string }>("SELECT id,name FROM playlists WHERE sync_status <> 'deleting' ORDER BY name"),
      db.getFirstAsync<{ status: string }>('SELECT status FROM aggregation_jobs WHERE id=1'),
    ]);
    return { categories, years, countries, languages, qualities, sources, status: job?.status ?? 'pending' };
  }
  async canPlay(kind: string, id: string) {
    const db = await getDatabase();
    const row = await db.getFirstAsync<{ adult: number; available:number }>(`SELECT MAX(c.adult,COALESCE(parent.adult,0)) AS adult,s.available FROM aggregation_sources s JOIN canonical_contents c ON c.id=s.canonical_id LEFT JOIN canonical_contents parent ON parent.id=c.parent_id WHERE s.legacy_kind=? AND s.legacy_id=? LIMIT 1`, kind, id);
    if(row?.available===0)return false;
    if(catalogParental.allowed())return true;
    if (row?.adult) return false;
    const table = kind === 'channel' ? 'channels' : kind === 'movie' ? 'movies' : kind === 'series' ? 'series' : null;
    const allowed=table?await db.getFirstAsync(`SELECT m.id FROM ${table} m WHERE m.id=? AND ${legacyCatalogVisibility('m',kind as 'channel'|'movie'|'series')}`,id)
      :kind==='episode'?await db.getFirstAsync(`SELECT ep.id FROM episodes ep JOIN series s ON s.id=ep.series_id WHERE ep.id=? AND ${legacyCatalogVisibility('s','series')} AND NOT EXISTS(SELECT 1 FROM aggregation_payloads raw WHERE raw.kind='episode' AND raw.legacy_id=ep.id AND json_extract(raw.payload,'$.is_adult') IN(1,'1'))`,id):null;
    return Boolean(allowed);
  }
  /**
   * Provider genre read after indexing (`get_vod_info` when a movie is opened): classifies its
   * identity now; the next indexing derives the same categories from the stored row.
   */
  async applyProviderGenre(kind: 'movie' | 'series', legacyId: string, genre: string, connection?: DB) {
    const raw: RawContent = { sourceId: '', playlistId: '', legacyKind: kind, legacyId, providerId: null, sourceKind: 'xtream', name: legacyId, category: '', genre, payload: {} };
    const ids = processBatch([raw], aggregationRules).contents[0]!.genres.filter(id => id !== 'other' && !id.startsWith('platform:'));
    if (!ids.length) return;
    // Inside a write transaction, its own connection (the main one would wait for it to end).
    const db = connection ?? await getDatabase();
    const source = await db.getFirstAsync<{ canonical_id: string; personal: string | null }>(`SELECT s.canonical_id,o.value_json AS personal FROM aggregation_sources s
      LEFT JOIN canonical_overrides o ON o.canonical_id=s.canonical_id WHERE s.legacy_kind=? AND s.legacy_id=? LIMIT 1`, kind, legacyId);
    // Categories chosen by the user stay as they are.
    if (!source || (source.personal && (JSON.parse(source.personal) as UserOverride).genres)) return;
    await runValues(db, 'INSERT OR IGNORE INTO canonical_assignments(canonical_id,category_id,origin,confidence) VALUES', ids.map(id => [source.canonical_id, id, 'provider', 90]));
    await db.runAsync("DELETE FROM canonical_assignments WHERE canonical_id=? AND category_id='other'", source.canonical_id);
    await refreshSearchTerms(db, [source.canonical_id]);
  }
  async presentation(kind: string, legacyId: string) {
    const db = await getDatabase();
    return db.getFirstAsync<{ canonicalId: string; title: string; status: string; year: number | null; isFavorite: number }>(`SELECT c.id AS canonicalId,c.title,c.status,c.release_year AS year,COALESCE(u.is_favorite,0) AS isFavorite FROM aggregation_sources s JOIN canonical_contents c ON c.id=s.canonical_id LEFT JOIN canonical_user_state u ON u.canonical_id=c.id WHERE s.legacy_kind=? AND s.legacy_id=? LIMIT 1`, kind, legacyId);
  }
  async details(kind: string, legacyId: string) {
    const db = await getDatabase();
    const row = await db.getFirstAsync<{canonicalId:string; title:string; metadata_json:string; decision_json:string; value_json:string|null }>(`SELECT c.id AS canonicalId,c.title,c.metadata_json,s.decision_json,o.value_json FROM aggregation_sources s JOIN canonical_contents c ON c.id=s.canonical_id LEFT JOIN canonical_overrides o ON o.canonical_id=c.id WHERE s.legacy_kind=? AND s.legacy_id=? LIMIT 1`,kind,legacyId);
    if (!row) return null;
    const normalized = JSON.parse(row.metadata_json) as NormalizedContent;
    const assignments=await db.getAllAsync<{id:string}>(`SELECT DISTINCT COALESCE(c.merged_into,c.id) AS id FROM canonical_assignments a JOIN canonical_categories c ON c.id=a.category_id WHERE a.canonical_id=? AND c.hidden=0`,row.canonicalId);
    return {title:row.title,genres:assignments.map(a=>a.id),adult:normalized.adult,override:row.value_json ? JSON.parse(row.value_json) as UserOverride : {},decision:JSON.parse(row.decision_json) as MatchDecision,
      rules:normalized.trace.map(t=>t.rule),evidence:Object.entries(normalized.metadata).filter(([key])=>['title','year','categories','country','language','quality'].includes(key)).map(([field,value])=>({field,origin:value.origin,confidence:value.confidence,verified:value.verified}))};
  }
  /**
   * Identities a search finds, with what ranks them (`searchRanking`), read twice:
   * - as typed: every word starts a word of the title or of a source name, or the title without its
   *   spaces starts with the typed text (`spiderman`, `canal plus`);
   * - as asked (`films fran\u00e7ais`, `nba`, `france 2`): the genre, language, country or quality the words
   *   name, and the other words. Those found only this way are `intentOnly`.
   * Many identities can match a short word: each reading checks visibility on the 400 likeliest first
   * (exact title, title start, title words, then source names only; the viewer's languages and
   * countries first) and keeps 200, instead of the first ones in title order.
   */
  async search(query: string, viewer: SearchViewer = NO_SEARCH_VIEWER): Promise<SearchCandidate[]> {
    const db = await getDatabase();
    const marks = viewerMarks(db);
    const intent = parseContentSearchIntent(query);
    // Word index when built (typed words start words of the title or of a source name), else a scan.
    const indexed = await searchIndexReady(db);
    const preferredTerms = [...viewer.countries.map(code => facetTerm('country', code)), ...viewer.languages.map(code => facetTerm('language', code))];
    const preferred = indexed && preferredTerms.length ? `EXISTS(SELECT 1 FROM search_terms p WHERE p.term IN(${preferredTerms.map(() => '?').join(',')}) AND p.search_key=m.key AND p.canonical_id=m.id)` : '0';
    const like = (words: string[]) => ({
      sql: words.map(() => `(c.search_key LIKE ? ESCAPE '\\' OR EXISTS(SELECT 1 FROM aggregation_sources original WHERE original.canonical_id=c.id AND original.name LIKE ? ESCAPE '\\'))`),
      params: words.flatMap(word => { const binding = `%${word.replace(/[\\%_]/g, '\\$&')}%`; return [binding, binding]; }),
    });
    const terms = (sql: string, params: Bind[]) => ({ sql: `SELECT canonical_id,search_key FROM search_terms WHERE ${sql}`, params });
    const read = async (m: { sql: string; params: Bind[] }, tier: { sql: string; params: Bind[] }, clauses: string[], params: Bind[]) => {
      const once = (limited: boolean) => db.getAllAsync<Omit<SearchCandidate, 'favorite' | 'watched'> & { seen: number }>(`WITH m(id,key) AS (${m.sql}),
        top(id,tier,preferred,len) AS (SELECT id,${tier.sql},${preferred},length(key) FROM m ORDER BY 2,3 DESC,4,key,id${limited ? ` LIMIT ${SEARCH_PREFILTER}` : ''})
        SELECT s.legacy_id AS id,c.id AS canonical,c.parent_id AS parent,CASE WHEN c.kind IN('live','unresolved') THEN 'channel' ELSE c.kind END AS kind,c.title AS title,
        CASE WHEN c.kind='episode' AND c.season_number>=0 AND c.episode_number>0 THEN 'S'||c.season_number||' E'||c.episode_number ELSE NULL END AS subtitle,
        s.country AS country,c.preferred AS preferred,
        (SELECT COUNT(*) FROM aggregation_sources a WHERE a.canonical_id=c.id AND a.available=1) AS copies,
        (SELECT COUNT(*) FROM top) AS seen
        FROM (SELECT c.id,c.kind,c.title,c.search_key,c.parent_id,c.season_number,c.episode_number,top.tier,top.preferred,top.len FROM top CROSS JOIN canonical_contents c ON c.id=top.id
        WHERE ${catalogParental.allowed() ? '1=1' : 'c.adult=0 AND NOT EXISTS(SELECT 1 FROM canonical_contents parent WHERE parent.id=c.parent_id AND parent.adult=1)'}
        AND NOT EXISTS(SELECT 1 FROM canonical_overrides o WHERE o.canonical_id=c.id AND json_extract(o.value_json,'$.hidden')=1)
        AND EXISTS(SELECT 1 FROM aggregation_sources a WHERE a.canonical_id=c.id AND a.available=1)
        AND (${clauses.length ? clauses.join(' AND ') : '1=1'}) ORDER BY top.tier,top.preferred DESC,top.len,c.search_key,c.id LIMIT ${SEARCH_KEPT}) c
        CROSS JOIN aggregation_sources s ON s.id=(SELECT pick.id FROM aggregation_sources pick WHERE pick.canonical_id=c.id AND pick.available=1 ORDER BY pick.priority DESC,${inAppLanguage('pick')} DESC,pick.id LIMIT 1)
        ORDER BY c.tier,c.preferred DESC,c.len,c.search_key,c.id`, ...m.params, ...tier.params, ...(preferred === '0' ? [] : preferredTerms), ...params);
      // Exact: when fewer identities than kept pass the checks among the first 400, every candidate is checked.
      const first = await once(true);
      const rows = first.length === 0 || (first.length < SEARCH_KEPT && first[0]!.seen >= SEARCH_PREFILTER) ? await once(false) : first;
      return rows.map(({ seen: _seen, ...row }) => row);
    };

    const readings: Promise<Omit<SearchCandidate, 'favorite' | 'watched'>[]>[] = [];
    const literal = requiredSearchWords(query);
    if (literal.length) {
      const key = titleKey(query), merged = key.replace(/(\S) plus(?= |$)/g, '$1+'), joined = joinedTitleKey(query);
      const byJoined = indexed && [...joined].length >= 3 && await joinedTitleIndexReady(db);
      const words = literal.map(() => `instr(' '||key,' '||?)>0`).join(' AND ');
      const tier = { sql: `CASE WHEN key IN(?,?) THEN 0 WHEN (key>=? AND key<?) OR (key>=? AND key<?)${byJoined ? ` OR (replace(key,' ','')>=? AND replace(key,' ','')<?)` : ''} THEN 1 WHEN ${words} THEN 2 ELSE 3 END`,
        params: [key, merged, ...prefixRange(key), ...prefixRange(merged), ...byJoined ? prefixRange(joined) : [], ...literal] };
      if (indexed) {
        const ranges = termRanges(literal.join(' '), 12).map(range => terms(range.sql, range.params));
        // Compound selects run left to right: (word \u2229 word \u2229 \u2026) \u222a titles without spaces.
        const sql = ranges.map(range => range.sql).join(' INTERSECT ') + (byJoined ? ` UNION SELECT id,search_key FROM canonical_contents WHERE replace(search_key,' ','')>=? AND replace(search_key,' ','')<?` : '');
        readings.push(read({ sql, params: [...ranges.flatMap(range => range.params), ...byJoined ? prefixRange(joined) : []] }, tier, [], []));
      } else {
        const scan = like(literal.slice(0, 10));
        readings.push(read({ sql: `SELECT c.id,c.search_key FROM canonical_contents c WHERE ${scan.sql.join(' AND ')}`, params: scan.params }, tier, [], []));
      }
    }
    const genre = aggregationRules.categories.some(c => c.id === intent.topic) ? intent.topic : intent.theme;
    if (genre || intent.kind || SEARCH_FACETS.some(field => intent[field])) {
      const clauses: string[] = [], params: Bind[] = [];
      const kinds = intent.kind === 'channel' ? "'live','unresolved'" : intent.kind === 'series' ? "'series'" : null;
      if (kinds) clauses.push(`c.kind IN(${kinds})`);
      const text = indexed ? [] : requiredSearchWords(intent.text).slice(0, 10);
      if (text.length) { const scan = like(text); clauses.push(...scan.sql); params.push(...scan.params); }
      // Candidates read from the word index: the other words, the language, country or quality asked for
      // (identities with any source carrying it) and the genre. Before the index is built: the genre's
      // assignments. The genre is then checked per identity.
      const facets = indexed ? [...SEARCH_FACETS.filter(field => intent[field]).map(field => facetTerm(field, intent[field]!)), ...genre ? [facetTerm('category', genre)] : []] : [];
      const sets = [...indexed ? termRanges(requiredSearchWords(intent.text).join(' ')).map(range => terms(range.sql, range.params)) : [], ...facets.map(term => terms('term=?', [term]))];
      if (sets.length && genre) { clauses.push('EXISTS(SELECT 1 FROM canonical_assignments a WHERE a.canonical_id=c.id AND a.category_id=?)'); params.push(genre); }
      // Exact check: one available source carries all of them.
      const sourceClauses = ['f.canonical_id=c.id', 'f.available=1'];
      for (const field of SEARCH_FACETS) if (intent[field]) { sourceClauses.push(`f.${field}=?`); params.push(intent[field]!); }
      if (sourceClauses.length > 2) clauses.push(`EXISTS(SELECT 1 FROM aggregation_sources f WHERE ${sourceClauses.join(' AND ')})`);
      const m = sets.length ? { sql: sets.map(set => set.sql).join(' INTERSECT '), params: sets.flatMap(set => set.params) }
        : genre ? { sql: 'SELECT a.canonical_id,c.search_key FROM canonical_assignments a JOIN canonical_contents c ON c.id=a.canonical_id WHERE a.category_id=?', params: [genre] }
        : { sql: `SELECT id,search_key FROM canonical_contents${kinds ? ` WHERE kind IN(${kinds})` : ''}`, params: [] };
      readings.push(read(m, { sql: '0', params: [] }, clauses, params).then(rows => rows.map(row => ({ ...row, intentOnly: true }))));
    }
    const found = new Map<string, Omit<SearchCandidate, 'favorite' | 'watched'>>();
    for (const row of (await Promise.all(readings)).flat()) if (!found.has(row.canonical)) found.set(row.canonical, row);
    const { favorites, watched } = await marks;
    return [...found.values()].map(row => ({ ...row, favorite: favorites.has(row.canonical) ? 1 : 0, watched: watched.has(row.canonical) ? 1 : 0 }));
  }
  async prioritize(sourceId: string) {
    preferredCopies++;
    const db = await getDatabase();
    await db.runAsync(`UPDATE aggregation_sources SET priority=CASE WHEN id=? THEN 100 ELSE 0 END WHERE canonical_id=(SELECT canonical_id FROM aggregation_sources WHERE id=?)`, sourceId, sourceId);
    const series=await db.getFirstAsync<{canonical_id:string;playlist_id:string}>(`SELECT s.canonical_id,s.playlist_id FROM aggregation_sources s JOIN canonical_contents c ON c.id=s.canonical_id WHERE s.id=? AND c.kind='series'`,sourceId);
    if(series)await db.runAsync('UPDATE aggregation_sources SET priority=CASE WHEN playlist_id=? THEN 100 ELSE 0 END WHERE canonical_id IN(SELECT id FROM canonical_contents WHERE parent_id=?)',series.playlist_id,series.canonical_id);
    invalidateCatalogData();
  }
  async mergeValidated(from: string, into: string, reason: 'user' | 'external' | 'coordinates' = 'user') {
    const db = await getDatabase();
    if (from === into) return;
    const rows = await db.getAllAsync<{ id: string; metadata_json: string; parent_id: string | null }>('SELECT id,metadata_json,parent_id FROM canonical_contents WHERE id IN(?,?)', from, into);
    const left = rows.find(r => r.id === from), right = rows.find(r => r.id === into);
    if (!left || !right) throw new Error('Missing match identity');
    const a = JSON.parse(left.metadata_json) as NormalizedContent, b = JSON.parse(right.metadata_json) as CanonicalContent;
    const decision = decideMatch(a, { ...b, id: into, parentId: right.parent_id, status: 'identified' }, aggregationRules, reason === 'user' ? { userValidated: true } : reason==='coordinates'?{sameEpisodeCoordinates:true}:{ sameVerifiedExternalId: true });
    if (!decision.apply || (a.kind === 'episode' && left.parent_id !== right.parent_id)) throw new Error('Conflicting identities cannot be merged');
    const verified=await db.getAllAsync<{external_id:string}>("SELECT DISTINCT external_id FROM canonical_external_ids WHERE canonical_id IN(?,?) AND namespace='tmdb' AND verified=1",from,into);
    if(verified.length>1)throw new Error('Verified external identities conflict');
    if (await db.getFirstAsync('SELECT 1 FROM canonical_aliases WHERE old_id=?',into)) throw new Error('Select the current identity');
    const personal = await db.getAllAsync<{value_json:string}>('SELECT value_json FROM canonical_overrides WHERE canonical_id IN(?,?)',from,into);
    if (personal.length===2 && personal[0]!.value_json!==personal[1]!.value_json) throw new Error('Resolve personal corrections before merging');
    const merge = async (db:DB) => {
      await db.runAsync(`INSERT INTO canonical_user_state(canonical_id,is_favorite,position,duration,progress_updated_at)
        SELECT ?,is_favorite,position,duration,progress_updated_at FROM canonical_user_state WHERE canonical_id=?
        ON CONFLICT(canonical_id) DO UPDATE SET is_favorite=MAX(canonical_user_state.is_favorite,excluded.is_favorite),
          position=CASE WHEN COALESCE(excluded.progress_updated_at,'')>COALESCE(canonical_user_state.progress_updated_at,'') THEN excluded.position ELSE canonical_user_state.position END,
          duration=CASE WHEN COALESCE(excluded.progress_updated_at,'')>COALESCE(canonical_user_state.progress_updated_at,'') THEN excluded.duration ELSE canonical_user_state.duration END,
          progress_updated_at=MAX(COALESCE(canonical_user_state.progress_updated_at,''),COALESCE(excluded.progress_updated_at,''))`, into, from);
      await db.runAsync('UPDATE aggregation_sources SET canonical_id=?,decision_json=? WHERE canonical_id=?', into, JSON.stringify(decision), from);
      await db.runAsync(`INSERT OR IGNORE INTO canonical_assignments SELECT ?,category_id,origin,confidence FROM canonical_assignments WHERE canonical_id=?`, into, from);
      await db.runAsync(`INSERT OR IGNORE INTO canonical_overrides SELECT ?,value_json FROM canonical_overrides WHERE canonical_id=?`, into, from);
      await db.runAsync(`DELETE FROM canonical_external_ids WHERE canonical_id=? AND EXISTS(SELECT 1 FROM canonical_external_ids original WHERE original.canonical_id=? AND original.namespace=canonical_external_ids.namespace AND original.external_id=canonical_external_ids.external_id AND original.kind=canonical_external_ids.kind)`,into,from);
      await db.runAsync('UPDATE canonical_external_ids SET canonical_id=? WHERE canonical_id=?',into,from);
      await db.runAsync(`UPDATE canonical_contents SET metadata_json=(SELECT metadata_json FROM canonical_contents WHERE id=?),status='verified',adult=MAX(adult,?),
        title=COALESCE((SELECT json_extract(value_json,'$.title') FROM canonical_overrides WHERE canonical_id=?),?),release_year=COALESCE(release_year,?)
        WHERE id=? AND status<>'verified' AND (SELECT status FROM canonical_contents WHERE id=?)='verified'`,from,a.adult?1:0,into,a.title,a.year,into,from);
      await db.runAsync('UPDATE canonical_contents SET parent_id=? WHERE parent_id=?', into, from);
      await db.runAsync('UPDATE canonical_aliases SET canonical_id=? WHERE canonical_id=?',into,from);
      await db.runAsync(`INSERT INTO canonical_aliases(old_id,canonical_id) VALUES(?,?) ON CONFLICT(old_id) DO UPDATE SET canonical_id=excluded.canonical_id`, from, into);
      await refreshSearchTerms(db, [from, into]);
    };
    if(db.withExclusiveTransactionAsync)await db.withExclusiveTransactionAsync(tx=>merge(tx as DB));
    else await db.withTransactionAsync(()=>merge(db));
    if(a.kind==='series'){
      const duplicates=await db.getAllAsync<{id:string;target:string}>(`WITH ranked AS(SELECT id,FIRST_VALUE(id) OVER(PARTITION BY season_number,episode_number,episode_end ORDER BY id) AS target FROM canonical_contents c WHERE parent_id=? AND season_number>=0 AND episode_number>0 AND EXISTS(SELECT 1 FROM aggregation_sources s WHERE s.canonical_id=c.id AND s.available=1))SELECT id,target FROM ranked WHERE id<>target`,into);
      for(const episode of duplicates)try{await this.mergeValidated(episode.id,episode.target,'coordinates');}catch{/* Conflicting episode identities remain separate. */}
    }
    invalidateCatalogData();
  }
  async enrich(kind: 'movie' | 'series', legacyId: string, language: 'fr-FR' | 'en-US'): Promise<EnrichmentResult> {
    const db = await getDatabase();
    const row = await db.getFirstAsync<{ id: string; status: string; metadata_json: string }>(`SELECT c.id,c.status,c.metadata_json FROM canonical_contents c JOIN aggregation_sources s ON s.canonical_id=c.id WHERE s.legacy_kind=? AND s.legacy_id=? LIMIT 1`, kind, legacyId);
    if (!row) return { status: 'unresolved', reasons: ['catalog-index-not-ready'] };
    if (row.status === 'verified') return { status: 'verified', reasons: ['persisted-verification'] };
    const normalized = JSON.parse(row.metadata_json) as NormalizedContent;
    const outcome = await enrichMetadata(normalized, language);
    if (outcome.status !== 'verified' || !outcome.externalId || !outcome.metadata || outcome.kind !== kind) return outcome;
    const existing = await db.getFirstAsync<{ canonical_id: string }>(`SELECT canonical_id FROM canonical_external_ids WHERE namespace='tmdb' AND external_id=? AND kind=? AND verified=1`, outcome.externalId, kind);
    let id = row.id;
    if (existing && existing.canonical_id !== id) { await this.mergeValidated(id, existing.canonical_id, 'external'); id = existing.canonical_id; }
    const override = await db.getFirstAsync<{ value_json: string }>('SELECT value_json FROM canonical_overrides WHERE canonical_id=?', id);
    const personal = override ? JSON.parse(override.value_json) as UserOverride : {};
    const metadata = outcome.metadata;
    const title = personal.title ?? (typeof metadata.title === 'string' ? metadata.title : normalized.title);
    const year = typeof metadata.year === 'number' ? metadata.year : normalized.year;
    const adult=personal.adult??(normalized.adult||metadata.adult===true);
    const enriched = { ...normalized, title, year,adult, metadata: { ...normalized.metadata,
      title:{value:title,origin:personal.title?'user':'tmdb',confidence:100,verified:!personal.title},
      year:{value:year,origin:'tmdb',confidence:100,verified:true},
      enrichment: { value: metadata, origin: 'tmdb', confidence: 100, verified: true } } };
    await db.runAsync(`UPDATE canonical_contents SET title=?,search_key=?,release_year=?,metadata_json=?,status='verified',adult=? WHERE id=?`, title,
      title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), year, JSON.stringify(enriched), adult ? 1 : 0, id);
    await db.runAsync(`INSERT INTO canonical_external_ids(namespace,external_id,kind,canonical_id,verified) VALUES('tmdb',?,?,?,1) ON CONFLICT(namespace,external_id,kind,canonical_id) DO UPDATE SET verified=1`, outcome.externalId, kind, id);
    if(!personal.genres)await assignVerifiedGenres(db,id,metadata.genres);
    await refreshSearchTerms(db, [id]);
    const artwork = (path: unknown, size: string) => typeof path === 'string' && /^\/[\w-]+\.(jpg|png|webp)$/.test(path) ? `https://image.tmdb.org/t/p/${size}${path}` : null;
    const table = kind === 'movie' ? 'movies' : 'series';
    await db.runAsync(`UPDATE ${table} SET poster_url=COALESCE(?,poster_url),backdrop_url=COALESCE(?,backdrop_url),plot=COALESCE(?,plot),rating=COALESCE(?,rating) WHERE id IN(SELECT legacy_id FROM aggregation_sources WHERE canonical_id=? AND legacy_kind=?)`,
      artwork(metadata.posterPath, 'w500'), artwork(metadata.backdropPath, 'w780'), typeof metadata.plot === 'string' ? metadata.plot : null,
      typeof metadata.rating === 'number' ? metadata.rating : null, id, kind);
    invalidateCatalogData();
    return outcome;
  }
  async favorite(kind: string, legacyId: string, value: boolean) {
    const db = await getDatabase();
    const item = await this.presentation(kind, legacyId);
    if (!item) return;
    await db.runAsync(`INSERT INTO canonical_user_state(canonical_id,is_favorite) VALUES(?,?) ON CONFLICT(canonical_id) DO UPDATE SET is_favorite=excluded.is_favorite`, item.canonicalId, value ? 1 : 0);
    if (kind === 'movie' || kind === 'series') await db.runAsync(`UPDATE ${kind === 'movie' ? 'movies' : 'series'} SET is_favorite=? WHERE id IN(SELECT legacy_id FROM aggregation_sources WHERE canonical_id=? AND legacy_kind=?)`, value ? 1 : 0, item.canonicalId, kind);
  }
  async progress(kind: 'movie' | 'episode', legacyId: string, position: number | null, duration: number | null) {
    const db = await getDatabase();
    lastProgressAt=Math.max(Date.now(),lastProgressAt+1);
    await db.runAsync(`INSERT INTO canonical_user_state(canonical_id,position,duration,progress_updated_at)
      SELECT canonical_id,?,?,? FROM aggregation_sources WHERE legacy_kind=? AND legacy_id=? LIMIT 1
      ON CONFLICT(canonical_id) DO UPDATE SET position=excluded.position,duration=excluded.duration,progress_updated_at=excluded.progress_updated_at`,
    position, duration, new Date(lastProgressAt).toISOString(), kind, legacyId);
  }
  async continuing(limit = 16) {
    const db = await getDatabase();
    type Row = { mediaId: string; mediaKind: 'movie' | 'episode'; positionSeconds: number; durationSeconds: number; updatedAt: string; title: string; subtitle: string | null; imageUrl: string | null;
      season: number | null; episode: number | null; seriesRaw: string | null };
    const rows = await db.getAllAsync<Row>(`WITH progress AS(
      SELECT s.legacy_id AS mediaId,CASE c.kind WHEN 'episode' THEN 'episode' ELSE 'movie' END AS mediaKind,
        u.position AS positionSeconds,u.duration AS durationSeconds,u.progress_updated_at AS updatedAt,
        COALESCE(parent.title,c.title) AS title,CASE c.kind WHEN 'episode' THEN c.title END AS subtitle,
        COALESCE(m.poster_url,series.poster_url) AS imageUrl,ep.season_number AS season,ep.episode_number AS episode,series.name AS seriesRaw,
        ROW_NUMBER() OVER(PARTITION BY COALESCE(c.parent_id,c.id) ORDER BY u.progress_updated_at DESC) AS series_rank
      FROM canonical_user_state u CROSS JOIN canonical_contents c ON c.id=u.canonical_id
      JOIN aggregation_sources s ON s.id=(SELECT pick.id FROM aggregation_sources pick WHERE pick.canonical_id=c.id AND pick.available=1 ORDER BY ${watchedCopy('pick')} DESC,pick.priority DESC,${inAppLanguage('pick')} DESC,pick.id LIMIT 1)
      LEFT JOIN canonical_contents parent ON parent.id=c.parent_id LEFT JOIN movies m ON c.kind='movie' AND m.id=s.legacy_id
      LEFT JOIN episodes ep ON c.kind='episode' AND ep.id=s.legacy_id LEFT JOIN series ON series.id=ep.series_id
      WHERE c.kind IN('movie','episode') AND ${catalogParental.allowed()?'1=1':'c.adult=0 AND COALESCE(parent.adult,0)=0'}
    ) SELECT mediaId,mediaKind,positionSeconds,durationSeconds,updatedAt,title,subtitle,imageUrl,season,episode,seriesRaw FROM progress WHERE series_rank=1 AND positionSeconds IS NOT NULL AND durationSeconds>0 ORDER BY updatedAt DESC LIMIT ?`, limit);
    // An episode reads « S1 E3 · Le braquage », not the provider's name for it (`La Casa de Papel`, the series again).
    return rows.map(({ season, episode, seriesRaw, ...row }) => row.mediaKind === 'episode' && row.subtitle
      ? { ...row, subtitle: episodeLine(row.subtitle, [row.title, seriesRaw], season ?? -1, episode ?? -1, translate) } : row);
  }
  async category(action: 'rename' | 'merge' | 'hide' | 'create', id: string, value: string) {
    const db = await getDatabase();
    if (action === 'create') await db.runAsync(`INSERT INTO canonical_categories(id,label_fr,label_en,axis) VALUES(?,?,?,'custom')`, `custom:${id}`, value.slice(0, 100), value.slice(0, 100));
    else if (action === 'rename') await db.runAsync('UPDATE canonical_categories SET label_fr=?,label_en=? WHERE id=?', value.slice(0, 100), value.slice(0, 100), id);
    else if (action === 'hide') await db.runAsync('UPDATE canonical_categories SET hidden=? WHERE id=?', value === 'true' ? 1 : 0, id);
    else {
      const target = await db.getFirstAsync<{ id: string; merged_into: string | null }>('SELECT id,merged_into FROM canonical_categories WHERE id=?', value);
      if (!target || target.merged_into || target.id === id) throw new Error('Invalid category merge');
      await db.runAsync('UPDATE canonical_categories SET merged_into=? WHERE merged_into=?', value, id);
      await db.runAsync('UPDATE canonical_categories SET merged_into=? WHERE id=?', value, id);
    }
    invalidateCatalogData();
  }
  async override(kind: string, legacyId: string, value: UserOverride | null) {
    if (value?.adult === false && !catalogParental.allowed()) throw new Error('Unlock parental controls first');
    const db = await getDatabase();
    const source = await db.getFirstAsync<{ canonical_id: string }>('SELECT canonical_id FROM aggregation_sources WHERE legacy_kind=? AND legacy_id=? LIMIT 1', kind, legacyId);
    if (!source) return;
    if (value) await db.runAsync(`INSERT INTO canonical_overrides(canonical_id,value_json) VALUES(?,?) ON CONFLICT(canonical_id) DO UPDATE SET value_json=excluded.value_json`, source.canonical_id, JSON.stringify(value));
    else await db.runAsync('DELETE FROM canonical_overrides WHERE canonical_id=?', source.canonical_id);
    await db.runAsync("DELETE FROM canonical_assignments WHERE canonical_id=? AND origin='user'", source.canonical_id);
    await db.runAsync(`UPDATE aggregation_sources SET fingerprint='' WHERE canonical_id=?`, source.canonical_id);
    if(kind==='series')await db.runAsync(`UPDATE aggregation_sources SET fingerprint='' WHERE canonical_id IN(SELECT id FROM canonical_contents WHERE parent_id=?)`,source.canonical_id);
    lastRevision = ''; await db.runAsync(`UPDATE aggregation_jobs SET status='pending' WHERE id=1`);
    await this.ensure();
  }
  async splitSource(sourceId: string) {
    const db = await getDatabase();
    type SourceRow = { id: string; canonical_id: string; origin_kind: string; origin_id: string; legacy_kind: string; legacy_id: string };
    const row = await db.getFirstAsync<SourceRow>('SELECT id,canonical_id,origin_kind,origin_id,legacy_kind,legacy_id FROM aggregation_sources WHERE id=?', sourceId);
    if (!row) return;
    const parent = await db.getFirstAsync<{ parent_id: string | null }>('SELECT parent_id FROM canonical_contents WHERE id=?', row.canonical_id);
    const id = `canonical-split:${sourceId}`;
    const episodes = row.legacy_kind === 'series' ? await db.getAllAsync<SourceRow>(`SELECT s.id,s.canonical_id,s.origin_kind,s.origin_id,s.legacy_kind,s.legacy_id FROM aggregation_sources s JOIN episodes ep ON ep.id=s.legacy_id WHERE s.legacy_kind='episode' AND ep.series_id=? AND s.available=1`, row.legacy_id) : [];
    const values = await normalizedSources(db, [row, ...episodes]);
    const value = values.get(sourceId);
    if (!value) return;
    const split=async(db:DB)=>{
      await insertCanonical(db, id, value, parent?.parent_id ?? null);
      await db.runAsync('UPDATE aggregation_sources SET canonical_id=?,decision_json=? WHERE id=?', id, JSON.stringify({ level:'HIGH',score:100,apply:true,reasons:['user-separated-source'] }), sourceId);
      await db.runAsync(`INSERT OR IGNORE INTO canonical_user_state(canonical_id,is_favorite,position,duration,progress_updated_at) SELECT ?,is_favorite,position,duration,progress_updated_at FROM canonical_user_state WHERE canonical_id=?`, id,row.canonical_id);
      await db.runAsync(`INSERT OR IGNORE INTO canonical_assignments SELECT ?,category_id,origin,confidence FROM canonical_assignments WHERE canonical_id=?`,id,row.canonical_id);
      for(const episode of episodes){
        const episodeValue=values.get(episode.id);
        if(!episodeValue)continue;
        const childId=`canonical-split:${episode.id}`;
        await insertCanonical(db,childId,episodeValue,id);
        await db.runAsync(`INSERT OR IGNORE INTO canonical_user_state(canonical_id,is_favorite,position,duration,progress_updated_at) SELECT ?,is_favorite,position,duration,progress_updated_at FROM canonical_user_state WHERE canonical_id=?`,childId,episode.canonical_id);
        await db.runAsync(`INSERT OR IGNORE INTO canonical_assignments SELECT ?,category_id,origin,confidence FROM canonical_assignments WHERE canonical_id=?`,childId,episode.canonical_id);
        await db.runAsync('UPDATE aggregation_sources SET canonical_id=?,decision_json=? WHERE id=?',childId,JSON.stringify({level:'HIGH',score:100,apply:true,reasons:['user-separated-series-source']}),episode.id);
        await refreshSearchTerms(db,[childId,episode.canonical_id]);
      }
      await refreshSearchTerms(db,[id,row.canonical_id]);
    };
    if(db.withExclusiveTransactionAsync)await db.withExclusiveTransactionAsync(tx=>split(tx as DB));
    else await db.withTransactionAsync(()=>split(db));
    invalidateCatalogData();
  }
  async proposals(kind: string, legacyId: string) {
    const db = await getDatabase();
    return db.getAllAsync<{ canonicalId: string; title: string; year: number | null; reasons: string }>(`SELECT DISTINCT c.id AS canonicalId,c.title,c.release_year AS year,json_extract(s.decision_json,'$.reasons') AS reasons FROM aggregation_sources s
      JOIN canonical_contents c ON c.id=json_extract(s.decision_json,'$.candidateId')
      WHERE s.legacy_kind=? AND s.legacy_id=? AND json_extract(s.decision_json,'$.level')='MEDIUM' AND c.id<>s.canonical_id`, kind, legacyId);
  }
  async qualityReport() {
    const db = await getDatabase();
    // Deliberate whitelist: no titles, provider IDs, URLs or raw payloads.
    return { schema: 1, rules: aggregationRules.version, metrics: { ...lastMetrics, externalRequests: metadataRequestCount() },
      contents: await db.getAllAsync('SELECT kind,status,COUNT(*) AS count FROM canonical_contents GROUP BY kind,status'),
      decisions: await db.getAllAsync(`SELECT json_extract(decision_json,'$.level') AS level,COUNT(*) AS count FROM aggregation_sources GROUP BY level`),
      availableSources: (await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM aggregation_sources WHERE available=1'))?.count ?? 0 };
  }
}
export const aggregationRepository = new AggregationRepository();
