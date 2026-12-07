import { fetch as streamingFetch } from 'expo/fetch';
import { Inflate } from 'pako';
import { getDatabase, openBatchWriter } from '../storage/database';
import { loadCredentials } from '../storage/credentialVault';
import { indexProgrammeTitles, pruneProgrammeTitles } from '../repositories/searchIndex';
import { stableId } from '../utils/ids';
import { translate } from '../i18n';
import type { XtreamCredentials } from '../types/domain';
import { backgroundTurn } from './foregroundWork';
import { notifyGuideUpdated, setGuideLoading } from './guideUpdates';
import { withHttpResponse } from './httpRequest';
import { perfMark } from './perfMarkers';
import { createXmltvStream, type ParsedXmltvProgramme } from './xmltvParser';
import { normalizeXtreamServer } from './xtreamClient';

// What the Live screen, the player and the guide show: the evening already started and the next two
// days. A provider guide often lists a week for every channel it has: most of it is never looked at.
const GUIDE_PAST_MS = 3 * 60 * 60 * 1000;
const GUIDE_AHEAD_MS = 48 * 60 * 60 * 1000;
const GUIDE_TTL_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;
const MAX_GUIDE_BYTES = 1024 * 1024 * 1024;
// Rows per transaction: each one holds the other writes (favorites, resume points) for a moment only.
const ROWS_PER_TRANSACTION = 2000;
const ROWS_PER_STATEMENT = 100;
// The screens hear of the first programmes, then every so many transactions: each tells them to read the guide again.
const NOTIFY_EVERY = 25;
// A guide that failed is tried again when the app comes back to the foreground, five minutes after the failure at the earliest.
const RETRY_AFTER_FAILURE_MS = 5 * 60 * 1000;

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
  const titles = new Set<string>();
  const stats = { programmes: 0, bytes: 0, transactions: 0, longestMs: 0 };
  let pending: ParsedXmltvProgramme[] = [];
  const write = async () => {
    const rows = pending;
    pending = [];
    if (!rows.length) return;
    await backgroundTurn();
    let started = 0;
    await writer.transaction(async (connection) => {
      started = Date.now();
      for (let at = 0; at < rows.length; at += ROWS_PER_STATEMENT) {
        const part = rows.slice(at, at + ROWS_PER_STATEMENT);
        await connection.runAsync(`INSERT INTO epg_programmes (id, playlist_id, channel_tvg_id, title, description, starts_at, ends_at, sync_stamp)
          VALUES ${part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(',')}
          ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description, ends_at = excluded.ends_at, sync_stamp = excluded.sync_stamp`,
        ...part.flatMap((row) => [stableId('epg', `${playlistId}:${row.channelTvgId}:${row.startsAt}`), playlistId, row.channelTvgId, row.title, row.description, row.startsAt, row.endsAt, startedAt]));
      }
    });
    stats.transactions++;
    stats.longestMs = Math.max(stats.longestMs, Date.now() - started);
    if (stats.transactions % NOTIFY_EVERY === 1) notifyGuideUpdated();
  };
  const stream = createXmltvStream((channel) => channels.has(channel), (programme) => {
    if (programme.endsAt < from || programme.startsAt > to) return;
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
      const decoder = new TextDecoder();
      let inflater: Inflate | null | undefined;
      try {
        for (;;) {
          const { done, value } = await read();
          if (done) break;
          progress();
          stats.bytes += value.byteLength;
          if (stats.bytes > MAX_GUIDE_BYTES) throw new Error(translate('Le guide TV dépasse la taille maximale autorisée.', 'The TV guide exceeds the maximum allowed size.'));
          // Gzip is recognized by its first bytes: some transports already unpacked it.
          if (inflater === undefined) {
            inflater = value[0] === 0x1f && value[1] === 0x8b ? new Inflate({ chunkSize: 65_536 }) : null;
            if (inflater) inflater.onData = (chunk: Uint8Array) => stream.push(decoder.decode(chunk, { stream: true }));
          }
          if (inflater) {
            inflater.push(value, false);
            if (inflater.err) throw new Error(translate('Le guide TV compressé est invalide.', 'The compressed TV guide is invalid.'));
          } else stream.push(decoder.decode(value, { stream: true }));
          if (pending.length >= ROWS_PER_TRANSACTION) await write();
        }
        if (inflater) inflater.push(new Uint8Array(0), true);
        stream.push(decoder.decode());
        stream.end();
      } finally {
        reader?.releaseLock();
      }
    }, { fetcher, timeoutMs: 20 * 60 * 1000, idleTimeoutMs: 60_000, headers: { Accept: 'application/xml, text/xml, application/gzip' } });
    await write();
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
    const words = [...titles];
    for (let at = 0; at < words.length; at += 2000) {
      await backgroundTurn();
      await writer.transaction((connection) => indexProgrammeTitles(connection, words.slice(at, at + 2000)));
    }
    await writer.transaction((connection) => pruneProgrammeTitles(connection));
    await recordGuide(writer, playlistId, endpoint, null, startedAt + GUIDE_TTL_MS);
    perfMark('guide', startedAt, stats);
    return stats.programmes;
  } catch (error) {
    await write().catch(() => undefined);
    await recordGuide(writer, playlistId, endpoint, error instanceof Error ? error.message : String(error), startedAt + RETRY_MS).catch(() => undefined);
    throw error;
  } finally {
    await writer.close();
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
