import { fetch as streamingFetch } from 'expo/fetch';
import { Inflate } from 'pako';
import { getDatabase, openBatchWriter } from '../storage/database';
import { loadCredentials } from '../storage/credentialVault';
import { buildProgrammeIndex, indexProgrammeTitles, markProgrammeIndexStale, pruneProgrammeTitles } from '../repositories/searchIndex';
import { stableId } from '../utils/ids';
import { translate } from '../i18n';
import type { XtreamCredentials } from '../types/domain';
import { catalogOrganizing } from './catalogOrganizing';
import { guideNetworkAllowed } from './guideNetwork';
import { GUIDE_KEPT_AHEAD_MS, GUIDE_KEPT_PAST_MS } from './guideWindow';
import { backgroundTurn } from './foregroundWork';
import { createCoreGuideReader } from './guideReader';
import { notifyGuideUpdated, setGuideLoading } from './guideUpdates';
import { withHttpResponse } from './httpRequest';
import { perfMark } from './perfMarkers';
import { createXmltvStream, type ParsedXmltvProgramme } from './xmltvParser';
import { normalizeXtreamServer } from './xtreamClient';

// What the Live screen, the player and the guide show: the evening already started and the next two
// days. A provider guide often lists a week for every channel it has: most of it is never looked at.
// Both stay inside the window any guide is kept in (`guideWindow.ts`).
const GUIDE_PAST_MS = Math.min(3 * 60 * 60 * 1000, GUIDE_KEPT_PAST_MS);
const GUIDE_AHEAD_MS = Math.min(48 * 60 * 60 * 1000, GUIDE_KEPT_AHEAD_MS);
const GUIDE_TTL_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;
const MAX_GUIDE_BYTES = 1024 * 1024 * 1024;
// Rows per transaction: each one holds the other writes (favorites, resume points) for a moment only.
const ROWS_PER_TRANSACTION = 2000;
const ROWS_PER_STATEMENT = 100;
const insertProgrammes = (rows: number) => `INSERT INTO epg_programmes (id, playlist_id, channel_tvg_id, title, description, starts_at, ends_at, sync_stamp)
  VALUES ${Array(rows).fill('(?, ?, ?, ?, ?, ?, ?, ?)').join(',')}
  ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description, ends_at = excluded.ends_at, sync_stamp = excluded.sync_stamp`;
const INSERT_FULL_STATEMENT = insertProgrammes(ROWS_PER_STATEMENT);
// Pieces of the guide that already arrived are read back to back, without leaving the thread: the catalog's
// classification, which shares it, waited seconds for its turn. While it runs, reading gives it one every 50 ms.
const TURN_MS = 50;
// The screens hear of the first programmes, then every so many transactions: each tells them to read the guide again.
const NOTIFY_EVERY = 25;
// A guide that failed is tried again when the app comes back to the foreground, five minutes after the failure at the earliest.
const RETRY_AFTER_FAILURE_MS = 5 * 60 * 1000;

const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Resolves once the catalog's classification is over, at once when none runs. */
function classificationOver() {
  if (!catalogOrganizing.get()) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const unsubscribe = catalogOrganizing.subscribe(() => {
      if (catalogOrganizing.get()) return;
      unsubscribe();
      resolve();
    });
  });
}

/** Title words of guides stored during a classification, once it is over (its own end may have come first). */
function indexTitlesAfterClassification() {
  void classificationOver().then(async () => {
    const indexer = await openBatchWriter();
    try { await buildProgrammeIndex(await getDatabase(), (task) => indexer.transaction(task)); } finally { await indexer.close(); }
  }).catch(() => undefined);
}

let guidesRequested = false;
let guidesJob: Promise<void> | null = null;
let guidesRetry = false;

/**
 * Downloads the guide of every Xtream source whose guide is missing or older than six hours; with
 * `retryFailed`, also those whose last download failed (a locked database, a stalled connection), which
 * otherwise wait an hour.
 */
export function syncXtreamGuides({ retryFailed = false } = {}): Promise<void> {
  guidesRequested = true;
  guidesRetry ||= retryFailed;
  guidesJob ??= (async () => {
    try {
      while (guidesRequested) {
        guidesRequested = false;
        const retry = guidesRetry;
        guidesRetry = false;
        // On mobile data, a phone waits for Wi-Fi (`onGuideNetwork` asks again then).
        if (!await guideNetworkAllowed()) break;
        const database = await getDatabase();
        const now = Date.now();
        // A failure is recorded to expire an hour after its attempt: five minutes after it, it expires in less than 55.
        const failedBefore = new Date(now + RETRY_MS - RETRY_AFTER_FAILURE_MS).toISOString();
        const due = await database.getAllAsync<{ id: string; endpoint: string }>(
          `SELECT p.id, p.endpoint FROM playlists p LEFT JOIN epg_sources e ON e.playlist_id = p.id
           WHERE p.source_kind = 'xtream' AND p.endpoint IS NOT NULL AND p.sync_status <> 'deleting'
             AND (e.expires_at IS NULL OR e.expires_at < ? OR (? AND e.last_error IS NOT NULL AND e.expires_at < ?))`,
          new Date(now).toISOString(), retry ? 1 : 0, failedBefore);
        if (due.length) setGuideLoading(true);
        for (const source of due) {
          const credentials = await loadCredentials(source.id);
          if (!credentials || !('username' in credentials)) continue;
          await syncXtreamGuide(source.id, source.endpoint, credentials).catch(() => undefined);
        }
      }
    } finally {
      guidesJob = null;
      setGuideLoading(false);
    }
  })();
  return guidesJob;
}

/**
 * Reads the provider's `xmltv.php` as it arrives and keeps the programmes of this source's channels in
 * the guide window. Programmes the provider no longer lists are deleted once the whole guide is read;
 * an interrupted download keeps the previous guide.
 */
export async function syncXtreamGuide(playlistId: string, serverUrl: string, credentials: XtreamCredentials, fetcher: typeof fetch = streamingFetch as unknown as typeof fetch) {
  const startedAt = Date.now();
  const database = await getDatabase();
  const endpoint = `${normalizeXtreamServer(serverUrl)}/xmltv.php`;
  const channels = new Set((await database.getAllAsync<{ tvg_id: string }>(
    "SELECT DISTINCT tvg_id FROM channels WHERE playlist_id = ? AND tvg_id IS NOT NULL AND tvg_id <> ''", playlistId)).map((row) => row.tvg_id));
  const from = new Date(startedAt - GUIDE_PAST_MS).toISOString();
  const to = new Date(startedAt + GUIDE_AHEAD_MS).toISOString();
  const writer = await openBatchWriter();
  // Android: the core reads the guide, gzip included, and writes its programmes (`guideReader.android.ts`).
  const core = createCoreGuideReader([...channels], from, to);
  let waiting = 0;
  const titles = new Set<string>();
  // `deferredTitles`: title words left to the end of the catalog's classification.
  const stats = { programmes: 0, bytes: 0, transactions: 0, longestMs: 0, deferredTitles: 0 };
  let pending: ParsedXmltvProgramme[] = [];
  const written = (started: number) => {
    stats.transactions++;
    stats.longestMs = Math.max(stats.longestMs, Date.now() - started);
    if (stats.transactions % NOTIFY_EVERY === 1) notifyGuideUpdated();
  };
  const write = async () => {
    if (core) {
      if (!waiting) return;
      waiting = 0;
      await backgroundTurn();
      let started = 0;
      await writer.transaction(async (connection) => {
        started = Date.now();
        await core.store(connection, playlistId, startedAt);
      });
      written(started);
      return;
    }
    const rows = pending;
    pending = [];
    if (!rows.length) return;
    // Ids and values are ready before the transaction: the other writes wait for its SQL alone.
    const statements: [string, (string | number | null)[]][] = [];
    for (let at = 0; at < rows.length; at += ROWS_PER_STATEMENT) {
      const part = rows.slice(at, at + ROWS_PER_STATEMENT);
      statements.push([part.length === ROWS_PER_STATEMENT ? INSERT_FULL_STATEMENT : insertProgrammes(part.length),
        part.flatMap((row) => [stableId('epg', `${playlistId}:${row.channelTvgId}:${row.startsAt}`), playlistId, row.channelTvgId, row.title, row.description, row.startsAt, row.endsAt, startedAt])]);
    }
    await backgroundTurn();
    let started = 0;
    await writer.transaction(async (connection) => {
      started = Date.now();
      for (const [sql, values] of statements) await connection.runAsync(sql, ...values);
    });
    written(started);
  };
  const stream = createXmltvStream({ wanted: (channel) => channels.has(channel), window: { from, to } }, (programme) => {
    pending.push(programme);
    titles.add(programme.title);
    stats.programmes++;
  });
  try {
    if (!channels.size) throw new Error(translate('Aucune chaîne de cette source n’a de guide TV.', 'No channel of this source has a TV guide.'));
    await withHttpResponse(`${endpoint}?${new URLSearchParams({ username: credentials.username, password: credentials.password })}`, async (response, progress) => {
      if (!response.ok) throw new Error(translate(`Le guide TV a répondu avec le statut ${response.status}.`, `The TV guide responded with status ${response.status}.`));
      const reader = response.body?.getReader();
      const read = reader ? () => reader.read() : (() => { let done = false; return async () => { if (done) return { done: true as const, value: undefined }; done = true; return { done: false as const, value: new Uint8Array(await response.arrayBuffer()) }; }; })();
      let inflater: Inflate | null | undefined;
      let turnStartedAt = Date.now();
      const giveTurn = async () => {
        if (Date.now() - turnStartedAt < TURN_MS || !catalogOrganizing.get()) return;
        await nextTurn();
        turnStartedAt = Date.now();
      };
      try {
        for (;;) {
          const { done, value } = await read();
          if (done) break;
          progress();
          stats.bytes += value.byteLength;
          if (stats.bytes > MAX_GUIDE_BYTES) throw new Error(translate('Le guide TV dépasse la taille maximale autorisée.', 'The TV guide exceeds the maximum allowed size.'));
          if (core) {
            waiting = await core.push(value);
            await giveTurn();
            if (waiting >= ROWS_PER_TRANSACTION) await write();
            continue;
          }
          // Gzip is recognized by its first bytes: some transports already unpacked it.
          if (inflater === undefined) {
            inflater = value[0] === 0x1f && value[1] === 0x8b ? new Inflate({ chunkSize: 65_536 }) : null;
            if (inflater) inflater.onData = (chunk: Uint8Array) => stream.push(chunk);
          }
          // One push per piece: a gzip member ending inside a piece is followed within that push.
          if (inflater) {
            inflater.push(value, false);
            if (inflater.err) throw new Error(translate('Le guide TV compressé est invalide.', 'The compressed TV guide is invalid.'));
          } else stream.push(value);
          await giveTurn();
          if (pending.length >= ROWS_PER_TRANSACTION) await write();
        }
        if (core) waiting = core.finish();
        if (inflater) inflater.push(new Uint8Array(0), true);
        stream.end();
      } finally {
        reader?.releaseLock();
      }
    }, { fetcher, timeoutMs: 20 * 60 * 1000, idleTimeoutMs: 60_000, headers: { Accept: 'application/xml, text/xml, application/gzip' } });
    await write();
    if (core) {
      stats.programmes = core.programmes();
      for (const title of core.titles()) titles.add(title);
    }
    if (!stats.programmes) throw new Error(translate('Le guide TV ne contient aucun programme pour ces chaînes.', 'The TV guide has no programme for these channels.'));
    // What the provider no longer lists, and what is over.
    for (;;) {
      await backgroundTurn();
      let deleted = 0;
      await writer.transaction(async (connection) => {
        deleted = (await connection.runAsync(`DELETE FROM epg_programmes WHERE rowid IN (SELECT rowid FROM epg_programmes
          WHERE playlist_id = ? AND (sync_stamp IS NULL OR sync_stamp <> ? OR ends_at < ?) LIMIT 5000)`, playlistId, startedAt, from)).changes;
      });
      if (deleted < 5000) break;
    }
    if (catalogOrganizing.get()) {
      // During the catalog's classification (a first import runs both at once), the seventy transactions of
      // title words made each of its batches wait. Search reads the titles themselves until the end of the
      // classification indexes them, or the next start should the app stop first.
      await writer.transaction((connection) => markProgrammeIndexStale(connection));
      stats.deferredTitles = titles.size;
      indexTitlesAfterClassification();
    } else {
      const words = [...titles];
      for (let at = 0; at < words.length; at += 2000) {
        await backgroundTurn();
        await writer.transaction((connection) => indexProgrammeTitles(connection, words.slice(at, at + 2000)));
      }
      await writer.transaction((connection) => pruneProgrammeTitles(connection));
    }
    await recordGuide(writer, playlistId, endpoint, null, startedAt + GUIDE_TTL_MS);
    perfMark('guide', startedAt, stats);
    return stats.programmes;
  } catch (error) {
    await write().catch(() => undefined);
    await recordGuide(writer, playlistId, endpoint, error instanceof Error ? error.message : String(error), startedAt + RETRY_MS).catch(() => undefined);
    throw error;
  } finally {
    await writer.close();
    core?.close();
    notifyGuideUpdated();
  }
}

// The address without the account: the credentials stay in the secure store.
async function recordGuide(writer: Awaited<ReturnType<typeof openBatchWriter>>, playlistId: string, endpoint: string, error: string | null, expiresAt: number) {
  await writer.transaction(async (connection) => {
    await connection.runAsync(`INSERT INTO epg_sources (playlist_id, endpoint, last_synced_at, expires_at, last_error) SELECT ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM playlists WHERE id = ? AND sync_status <> 'deleting')
      ON CONFLICT(playlist_id) DO UPDATE SET endpoint = excluded.endpoint, last_synced_at = COALESCE(excluded.last_synced_at, epg_sources.last_synced_at),
        expires_at = excluded.expires_at, last_error = excluded.last_error`,
    playlistId, endpoint, error ? null : new Date().toISOString(), new Date(expiresAt).toISOString(), error, playlistId);
  });
}
