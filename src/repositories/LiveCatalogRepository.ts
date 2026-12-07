import { perfMark } from '../services/perfMarkers';
import { getDatabase } from '../storage/database';
import { CHANNEL_IDENTITY_INDEX } from '../storage/migrations';
import { createLiveCatalogIndex, type LiveCatalogMemo, type LiveRecord, type LiveStation, type LiveVariant } from '../services/liveCatalog';
import { CHANNEL_DIRECTORY_VERSION, correctionKey, type ChannelCorrections } from '../services/channelDirectory';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';
import { isContentThemeId } from '../services/contentTaxonomy';
import { catalogParental } from '../storage/catalogParental';
import { foregroundWork } from '../services/foregroundWork';
import { liveCatalogSnapshot } from '../storage/liveCatalogSnapshot';

type SourceRow = { id: string; name: string; channel_count: number };
export type LiveSource = { id: string; name: string; expected: number; imported: number };
export type LiveCatalog = { stations: LiveStation[]; sources: LiveSource[]; streamCount: number };
type ActivityRow = { id: string; is_favorite: number; last_watched_at: string | null };
type MetadataRow = Omit<LiveRecord, 'isFavorite'> & { isFavorite: number; canonicalId?: string | null; canonicalKind?: string | null; canonicalGenres?: string | null; adult?: number; hidden?: number };

let cached: { revision: string; resolved?: LiveCatalog; pending: Promise<LiveCatalog> } | null = null;
let previous: LiveCatalog | null = null;
/** The saved catalog being read: the screen and a rebuild asking at once share one read. */
let staleRead: Promise<LiveCatalog | null> | null = null;
/** The catalog being saved after a build, in the background. */
let saving: Promise<void> = Promise.resolve();
/** Channels derived by the last build: a rebuild after an import derives only new or changed channels. */
const derived: LiveCatalogMemo = new Map();

export function staleLiveCatalog() { return cached?.resolved ?? previous; }
/** Settles once the last built catalog is saved (or its save gave up). */
export function liveCatalogSaved() { return saving; }
export function clearLiveCatalogCache() { cached = null; previous = null; staleRead = null; derived.clear(); }
// 7: channels carry the provider's order.
const INDEX_VERSION = 10;
/**
 * What the channels saved for the home screen must have been built with to be shown at startup: the
 * same catalog format and personal corrections, parental controls locked. Null while they are
 * unlocked: channels hidden from children are never saved.
 */
export function homeSnapshotKey() {
  return catalogParental.allowed() ? null : `${INDEX_VERSION}:${CHANNEL_DIRECTORY_VERSION}:${liveCatalogPreferences.revision()}`;
}
const METADATA_PAGE_SIZE = 1024;
/** Provider group headers and empty event slots, classified by aggregation, are not channels. */
/** A rebuild that a newer revision made useless stops and hands over the newer catalog. */
const SUPERSEDED = new Error('Live catalog superseded');
/** Whether the channel identity index exists: built once in the background, then always there. */
let identityIndexed = false;

/**
 * Builds the index the live catalog reads channel identities through. It reads every aggregation row
 * (about 90 s with 200,000 titles on a TV), so it runs after startup on a connection of its own:
 * screens keep reading meanwhile, and the live catalog uses it as soon as it exists.
 */
export async function buildChannelIdentityIndex() {
  const db = await getDatabase();
  if (await hasChannelIdentityIndex(db)) return;
  await db.withExclusiveTransactionAsync(async (tx) => { await tx.execAsync(CHANNEL_IDENTITY_INDEX); });
  identityIndexed = true;
}

async function hasChannelIdentityIndex(db: Database) {
  identityIndexed ||= Boolean(await db.getFirstAsync("SELECT 1 AS found FROM sqlite_master WHERE type='index' AND name='aggregation_channel_identity'"));
  return identityIndexed;
}

const hiddenBySystem = (genres: string | null | undefined) => Boolean(genres && /(?:^|,)(?:separator|placeholder)(?:,|$)/.test(genres));

function validSnapshot(value: unknown): value is LiveCatalog {
  if (!value || typeof value !== 'object') return false;
  const catalog = value as LiveCatalog;
  const nullableText = (item: unknown) => item === null || typeof item === 'string';
  if (!Array.isArray(catalog.stations) || !Array.isArray(catalog.sources) || !Number.isSafeInteger(catalog.streamCount) || catalog.streamCount < 0) return false;
  const ids = new Set<string>();
  for (const station of catalog.stations) {
    if (!station || typeof station.id !== 'string' || typeof station.name !== 'string' || typeof station.searchText !== 'string' || typeof station.sortKey !== 'string' || typeof station.isFavorite !== 'boolean' || !nullableText(station.network) || !nullableText(station.country) || !nullableText(station.logoUrl) || !nullableText(station.lastWatchedAt) || !isContentThemeId(station.theme) || !Array.isArray(station.variants) || !station.variants.length) return false;
    for (const variant of station.variants) {
      if (!variant || typeof variant.id !== 'string' || ids.has(variant.id) || typeof variant.playlistId !== 'string' || typeof variant.name !== 'string' || typeof variant.sourceName !== 'string' || typeof variant.categoryName !== 'string' || typeof variant.displayName !== 'string' || typeof variant.searchText !== 'string' || typeof variant.isFavorite !== 'boolean' || !nullableText(variant.country) || !nullableText(variant.language) || !nullableText(variant.logoUrl) || !nullableText(variant.tvgId) || !nullableText(variant.tvgName) || !nullableText(variant.lastWatchedAt) || ![null, '4k', 'fhd', 'hd', 'sd'].includes(variant.quality)) return false;
      ids.add(variant.id);
    }
  }
  return ids.size === catalog.streamCount && catalog.sources.every((source) => source && typeof source.id === 'string' && typeof source.name === 'string' && Number.isSafeInteger(source.expected) && source.expected >= 0 && Number.isSafeInteger(source.imported) && source.imported >= 0);
}

type Database = Awaited<ReturnType<typeof getDatabase>>;

/** About 2.5 MB of text per saved part with a large provider. */
const STATIONS_PER_PART = 2000;
function snapshotParts(catalog: LiveCatalog) {
  const parts = [JSON.stringify({ sources: catalog.sources, streamCount: catalog.streamCount })];
  for (let offset = 0; offset < catalog.stations.length; offset += STATIONS_PER_PART) parts.push(JSON.stringify(catalog.stations.slice(offset, offset + STATIONS_PER_PART)));
  return parts;
}
function fromSnapshotParts([head, ...rest]: string[]): unknown {
  const header: unknown = JSON.parse(head ?? 'null');
  if (!header || typeof header !== 'object') return null;
  const stations: unknown[] = [];
  for (const part of rest) {
    const chunk: unknown = JSON.parse(part);
    if (!Array.isArray(chunk)) return null;
    for (const station of chunk) stations.push(station);
  }
  return { ...header, stations };
}

/**
 * What a snapshot was built from. Before the bar: what must match for an older snapshot to be shown
 * while the new one is built (format, parental controls, personal corrections, the sources themselves).
 * After it: what a synchronization moves (channel rows, channel identities, channel counts).
 */
async function catalogRevision(db: Database) {
  const sources = await db.getAllAsync<SourceRow>(
    "SELECT id, name, channel_count FROM playlists WHERE sync_status <> 'deleting' ORDER BY id",
  );
  const counter = await db.getFirstAsync<{ value: number }>('SELECT value FROM live_catalog_revision WHERE id = 1');
  // Only changes to channels' identities move this clock: reclassifying a movie keeps the snapshot.
  const canonicalClock = await db.getFirstAsync<{ value: number }>('SELECT value FROM live_presentation_clock WHERE id=1');
  const stableKey = `${INDEX_VERSION}:${CHANNEL_DIRECTORY_VERSION}:${catalogParental.allowed()}:${liveCatalogPreferences.revision()}:${JSON.stringify(sources.map(({ id, name }) => [id, name]))}`;
  const revision = `${stableKey}|${canonicalClock?.value ?? 0}:${counter?.value ?? 0}:${JSON.stringify(sources.map((source) => source.channel_count))}`;
  return { sources, counter, revision, stableKey };
}

/**
 * The stations of the channel catalog: the copies the names group (`France 2 HD`, `France 2 FHD`), joined
 * with those the catalog identifies as one channel. A copy the viewer split, here or in the catalog, stays
 * alone. Each station takes the identity of its first identified copy: favorites and history follow it.
 */
export function groupByIdentity(named: LiveStation[], canonical: ReadonlyMap<string, { id: string; genres: string[] }>, corrections: ChannelCorrections) {
  type Unit = { station: LiveStation; variants: LiveVariant[]; separate: boolean };
  const units: Unit[] = [];
  for (const station of named) {
    const together: LiveVariant[] = [];
    for (const variant of station.variants) {
      const identity = canonical.get(variant.id);
      const split = corrections[correctionKey(variant.playlistId, variant.id)]?.separate || identity?.id.startsWith('canonical-split:');
      if (split) units.push({ station, variants: [variant], separate: true });
      else together.push(variant);
    }
    if (together.length) units.push({ station, variants: together, separate: false });
  }
  // Units sharing an identity become one station (union-find on the unit indexes).
  const parent = units.map((_, index) => index);
  const root = (index: number): number => { while (parent[index] !== index) index = parent[index] = parent[parent[index]!]!; return index; };
  const unitOf = new Map<string, number>();
  units.forEach((unit, index) => {
    if (unit.separate) return;
    for (const variant of unit.variants) {
      const identity = canonical.get(variant.id)?.id;
      if (!identity) continue;
      const other = unitOf.get(identity);
      if (other === undefined) unitOf.set(identity, index);
      else { const a = root(other), b = root(index); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); }
    }
  });
  const grouped = new Map<number, LiveStation>();
  units.forEach((unit, index) => {
    const key = root(index);
    const existing = grouped.get(key);
    if (existing) {
      for (const variant of unit.variants) {
        existing.variants.push(variant);
        existing.isFavorite ||= variant.isFavorite;
        if ((variant.lastWatchedAt ?? '') > (existing.lastWatchedAt ?? '')) existing.lastWatchedAt = variant.lastWatchedAt;
      }
      existing.logoUrl ||= unit.station.logoUrl;
      return;
    }
    const first = unit.variants[0]!;
    const identity = canonical.get(first.id);
    const custom = corrections[correctionKey(first.playlistId, first.id)];
    const named = unit.variants.map((variant) => canonical.get(variant.id)?.id).find(Boolean);
    const id = unit.separate ? identity ? custom?.separate ? `${identity.id}:${first.id}` : identity.id : unit.station.id : named ?? unit.station.id;
    grouped.set(key, { ...unit.station, id, variants: [...unit.variants], isFavorite: unit.variants.some((variant) => variant.isFavorite),
      lastWatchedAt: unit.variants.reduce<string | null>((last, variant) => (variant.lastWatchedAt ?? '') > (last ?? '') ? variant.lastWatchedAt : last, null),
      // `other` from aggregation must not hide what the name or network says (`ESPN` -> sports).
      theme: custom?.theme ?? identity?.genres.filter(isContentThemeId).find(genre => genre !== 'other') ?? unit.station.theme });
  });
  return [...grouped.values()];
}

export class LiveCatalogRepository {
  /**
   * The last saved catalog while the current one is being built, after a synchronization changed
   * channels: the screens show it at once instead of waiting for every channel to be read again.
   * Never one built for other sources, other personal corrections or with parental controls unlocked.
   * Null when the saved catalog is current (`load` returns it quickly) or there is none.
   */
  async stale(): Promise<LiveCatalog | null> {
    const inMemory = staleLiveCatalog();
    if (inMemory) return inMemory;
    const reading = staleRead ?? this.readStale();
    staleRead = reading;
    try { return await reading; } finally { if (staleRead === reading) staleRead = null; }
  }

  private async readStale(): Promise<LiveCatalog | null> {
    try {
      const db = await getDatabase();
      const { revision, stableKey } = await catalogRevision(db);
      const saved = liveCatalogSnapshot.revision();
      if (!saved || saved === revision || !saved.startsWith(`${stableKey}|`)) return null;
      const snapshot = await liveCatalogSnapshot.read(saved);
      if (!snapshot) return null;
      const value = fromSnapshotParts(snapshot.parts);
      // `load` may have finished meanwhile: its catalog wins.
      if (staleLiveCatalog() || !validSnapshot(value)) return staleLiveCatalog();
      previous = value;
      return value;
    } catch { return null; }
  }

  async load(_invalidationGeneration = 0, onProgress?: (stage: 'sources' | 'channels' | 'grouping') => void): Promise<LiveCatalog> {
    const started = Date.now();
    onProgress?.('sources');
    const db = await getDatabase();
    const { sources, counter, revision } = await catalogRevision(db);
    if (cached?.revision === revision) return cached.resolved ?? cached.pending;
    onProgress?.('channels');
    const entry = { revision } as NonNullable<typeof cached>;
    const superseded = () => { if (cached !== entry) throw SUPERSEDED; };
    // Read every imported channel, including null/missing provider categories.
    // Only lightweight catalog metadata crosses to JS; playback URLs stay in SQLite.
    const rebuild = async () => {
      const counts = new Map<string, number>();
      const corrections = liveCatalogPreferences.read();
      // A session's first build (after a synchronization changed channels) takes the unchanged channels
      // from the catalog saved last, for the same sources and corrections, instead of deriving them all.
      const seedAt = Date.now();
      const seedCatalog = derived.size ? null : staleLiveCatalog() ?? await this.stale();
      const seeds = seedCatalog ? new Map(seedCatalog.stations.flatMap((station) => station.variants.map((variant) => [variant.id, variant] as const))) : undefined;
      const seeding = Date.now() - seedAt;
      superseded();
      const index = createLiveCatalogIndex(corrections, derived, seeds);
      const canonical = new Map<string, { id: string; genres: string[] }>();
      let streamCount = 0;
      let cursor: string | null = null;
      let sliceStarted = Date.now();
      // Where the time goes, for the logs: reading pages, grouping names, handing the thread back, finishing.
      const spent = { read: 0, group: 0, yields: 0, pages: 0 };
      // SQLite would pick the unique index, which reads each whole aggregation row: name the narrow one.
      const identityJoin = await hasChannelIdentityIndex(db) ? 'INDEXED BY aggregation_channel_identity ' : '';
      while (true) {
        const readAt = Date.now();
        const rows: MetadataRow[] = await db.getAllAsync<MetadataRow>(
          `SELECT ch.id, ch.playlist_id AS playlistId, p.name AS sourceName, p.source_kind AS sourceKind,
       COALESCE(c.name, '') AS categoryName, ch.name, ch.tvg_id AS tvgId,
       ch.tvg_name AS tvgName, ch.logo_url AS logoUrl, ch.country, ch.language,
       ch.is_favorite AS isFavorite, ch.last_watched_at AS lastWatchedAt, ch.provider_order AS providerOrder,
       agg.canonical_id AS canonicalId,cc.kind AS canonicalKind,COALESCE(cc.adult,0) AS adult,
       (SELECT json_extract(value_json,'$.hidden') FROM canonical_overrides WHERE canonical_id=cc.id) AS hidden,
       (SELECT GROUP_CONCAT(category_id) FROM canonical_assignments ca WHERE ca.canonical_id=cc.id) AS canonicalGenres
       FROM channels ch JOIN playlists p ON p.id = ch.playlist_id AND p.sync_status <> 'deleting'
       LEFT JOIN categories c ON c.id = ch.category_id
       LEFT JOIN aggregation_sources agg ${identityJoin}ON agg.origin_kind='channel' AND agg.origin_id=ch.id AND agg.playlist_id=ch.playlist_id
       LEFT JOIN canonical_contents cc ON cc.id=agg.canonical_id
       ${cursor === null ? '' : 'WHERE ch.id > ?'} ORDER BY ch.id LIMIT ?`,
          ...(cursor === null ? [METADATA_PAGE_SIZE] : [cursor, METADATA_PAGE_SIZE]),
        );
        sliceStarted = Date.now();
        spent.read += sliceStarted - readAt; spent.pages++;
        if (!streamCount) onProgress?.('grouping');
        for (const row of rows) counts.set(row.playlistId, (counts.get(row.playlistId) ?? 0) + 1);
        const liveRows = rows.filter(row => (!row.canonicalKind || row.canonicalKind === 'live' || row.canonicalKind === 'unresolved') && !row.hidden && !hiddenBySystem(row.canonicalGenres) && (catalogParental.allowed() || !row.adult && !/(?:^|[\s|:/_-])(?:XXX|ADULTS?|ADULTES?|18\+)(?:$|[\s|:/_-])/i.test(row.categoryName)));
        for (const row of liveRows) if (row.canonicalId) canonical.set(row.id, { id: row.canonicalId, genres: row.canonicalGenres?.split(',') ?? [] });
        streamCount += liveRows.length;
        for (let offset = 0; offset < liveRows.length; offset += 32) {
          const groupAt = Date.now();
          index.add(liveRows.slice(offset, offset + 32).map((row) => ({ ...row, isFavorite: Boolean(row.isFavorite) })));
          spent.group += Date.now() - groupAt;
          // Use a time budget, not 750 records (~hundreds of ms on a small TV). Each yield costs a
          // native timer round trip (8-14 ms on a TV): 12 ms slices spent as long waiting as working.
          // Limit native-to-JS transfers too: never materialize the entire raw catalog.
          if (Date.now() - sliceStarted >= 24 && offset + 32 < rows.length) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            superseded();
            sliceStarted = Date.now(); spent.yields++;
          }
        }
        if (rows.length < METADATA_PAGE_SIZE) break;
        cursor = rows.at(-1)!.id;
        // No timer here: reading the next page already hands the JS thread back.
        superseded();
      }
      const finishAt = Date.now();
      const stations = groupByIdentity(index.finish(), canonical, corrections);
      perfMark('catalog-built', started, { stations: stations.length, streams: streamCount, ...spent, finish: Date.now() - finishAt, seeds: seeds?.size ?? 0, seeding }, 'live');
      return { stations, streamCount,
        sources: sources.map((source) => ({ id: source.id, name: source.name,
          expected: source.channel_count, imported: counts.get(source.id) ?? 0 })) };
    };
    // The screen waits for it: aggregation batches wait until it is built.
    const pending = foregroundWork(async () => {
      try {
        const readAt = Date.now();
        const snapshot = await liveCatalogSnapshot.read(revision);
        if (snapshot) {
          const parseAt = Date.now();
          const value = fromSnapshotParts(snapshot.parts);
          const checkAt = Date.now();
          if (validSnapshot(value)) {
            perfMark('catalog-snapshot', started, { stations: value.stations.length, before: readAt - started, read: parseAt - readAt, parse: checkAt - parseAt, check: Date.now() - checkAt, parts: snapshot.parts.length }, 'live');
            return value;
          }
        }
        // Why the catalog is built again: nothing saved, or saved for another revision.
        const saved = liveCatalogSnapshot.revision();
        perfMark('catalog-unsaved', readAt, { saved: saved ? 1 : 0, sameSources: saved?.split('|')[0] === revision.split('|')[0] ? 1 : 0 }, 'live');
      } catch (error) {
        // A corrupt/evicted derived snapshot must never block the real catalog.
        console.warn(`perf:live:catalog-unreadable ${error instanceof Error ? error.message.slice(0, 160) : 'unknown'}`);
      }
      let value: LiveCatalog;
      try { value = await rebuild(); }
      catch (error) {
        // Imports invalidate the catalog several times: only the newest rebuild runs to the end.
        if (error === SUPERSEDED) return this.load(_invalidationGeneration, onProgress);
        throw error;
      }
      // Saved after the catalog is shown: the write waits behind catalog writes (aggregation batches).
      // If an import changed metadata while we were yielding, do not publish a snapshot stamped with
      // the old revision. The next focus will revalidate.
      saving = (async () => {
        const latest = await db.getFirstAsync<{ value: number }>('SELECT value FROM live_catalog_revision WHERE id = 1');
        if (latest?.value !== counter?.value) { perfMark('catalog-save-skipped', started, { counter: counter?.value ?? 0, latest: latest?.value ?? 0 }, 'live'); return; }
        const savingAt = Date.now();
        const parts = snapshotParts(value);
        const writeAt = Date.now();
        await liveCatalogSnapshot.write(revision, parts);
        perfMark('catalog-saved', savingAt, { stringify: writeAt - savingAt, write: Date.now() - writeAt, kb: Math.round(parts.reduce((total, part) => total + part.length, 0) / 1024) }, 'live');
        // Saved in SQLite by earlier versions: tens of megabytes no longer read. Deleted once, not
        // written again at every save (that write met the catalog's and failed: « database is locked »).
        if (await db.getFirstAsync("SELECT 1 FROM catalog_snapshots WHERE cache_key = 'live'")) await db.runAsync("DELETE FROM catalog_snapshots WHERE cache_key = 'live'");
      })().catch((error: unknown) => { console.warn(`perf:live:catalog-save-failed ${error instanceof Error ? error.message.slice(0, 160) : 'unknown'}`); });
      return value;
    });
    previous = cached?.resolved ?? previous;
    entry.pending = pending;
    cached = entry;
    void pending.then((resolved) => { if (cached === entry) entry.resolved = resolved; },
      () => { if (cached === entry) cached = null; });
    return pending;
  }

  async activity(catalog: LiveCatalog): Promise<LiveCatalog> {
    const db = await getDatabase();
    const rows = await db.getAllAsync<ActivityRow>(
      // Two indexed reads (partial indexes of V20) instead of an OR that scans every channel.
      'SELECT id, is_favorite, last_watched_at FROM channels WHERE is_favorite = 1 UNION SELECT id, is_favorite, last_watched_at FROM channels WHERE last_watched_at IS NOT NULL',
    );
    const activity = new Map(rows.map((row) => [row.id, row]));
    let changed = false;
    const stations = catalog.stations.map((station) => {
      let latest: string | null = null;
      let favorite = false;
      const variants = station.variants.map((variant) => {
        const row = activity.get(variant.id);
        const isFavorite = Boolean(row?.is_favorite);
        const lastWatchedAt = row?.last_watched_at ?? null;
        favorite ||= isFavorite;
        if ((lastWatchedAt ?? '') > (latest ?? '')) latest = lastWatchedAt;
        return isFavorite === variant.isFavorite && lastWatchedAt === variant.lastWatchedAt
          ? variant : { ...variant, isFavorite, lastWatchedAt };
      });
      if (favorite === station.isFavorite && latest === station.lastWatchedAt && variants.every((variant, index) => variant === station.variants[index])) return station;
      changed = true;
      return { ...station, variants, isFavorite: favorite, lastWatchedAt: latest };
    });
    const result = changed ? { ...catalog, stations } : catalog;
    if (cached?.resolved === catalog) cached.resolved = result;
    return result;
  }
}
