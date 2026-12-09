import { getDatabase, openBatchWriter } from '../storage/database';
import { backgroundTurn } from '../services/foregroundWork';
import { perfMark } from '../services/perfMarkers';
import { liveCatalogSnapshot } from '../storage/liveCatalogSnapshot';
import { releaseFreePages } from '../storage/freePages';
import { providerPayload, UNSTORED_EVIDENCE } from './storedRecords';

type Writer = Awaited<ReturnType<typeof openBatchWriter>>;
type Connection = Parameters<Parameters<Writer['transaction']>[0]>[0];
type Stats = { rows: number; transactions: number; longestMs: number };

// Each transaction holds every other write (favorites, resume points): keep it short. Larger batches
// cost far less in total (each one rewrites the same index pages), so the size follows the device.
const REMOVAL_BUDGET_MS = 250;
// What a source owns, in the order it disappears. Catalog sources first: Movies and Series stop showing
// its titles, and deleting a title no longer updates them one by one (7x slower otherwise). Live hides
// the source at once. Deleting the source itself cascades to anything not listed here.
const OWNED_ROWS: [table: string, rows: string][] = [
  ['aggregation_sources', 'SELECT rowid FROM aggregation_sources WHERE playlist_id = ?'],
  ['aggregation_payloads', 'SELECT rowid FROM aggregation_payloads WHERE playlist_id = ?'],
  ['movies', 'SELECT rowid FROM movies WHERE playlist_id = ?'],
  ['episodes', 'SELECT e.rowid FROM episodes e JOIN series s ON s.id = e.series_id WHERE s.playlist_id = ?'],
  ['series', 'SELECT rowid FROM series WHERE playlist_id = ?'],
  ['channels', 'SELECT rowid FROM channels WHERE playlist_id = ?'],
  ['epg_programmes', 'SELECT rowid FROM epg_programmes WHERE playlist_id = ?'],
  ['epg_sources', 'SELECT rowid FROM epg_sources WHERE playlist_id = ?'],
  ['categories', 'SELECT rowid FROM categories WHERE playlist_id = ?'],
];
// Tables a removal may empty without their secondary indexes. Deleting rows in rowid order touches
// index pages all over each index, and every commit rewrites them: with the 500-row batches of a TV,
// 1.5 GB were written for a 200,000-title source, 0.6 GB without these indexes (on the TV emulator,
// these tables took 77 s instead of 95-121 s).
// Only when the source is the last one: nothing else reads these rows meanwhile. Unique indexes and
// the aggregation's indexes (queried by name) always stay.
const UNINDEXED_REMOVAL = new Set(['movies', 'episodes', 'series', 'channels', 'epg_programmes']);
// A dropped index is kept here until it is built again, so an interrupted removal restores it.
const INDEX_TASK = 'index:';

let removalRequested = false;
let removalJob: Promise<void> | null = null;

/**
 * Deletes the rows of every source being removed, including removals interrupted by the app closing,
 * then the catalog identities nothing points to any more.
 */
export function finishSourceRemovals(): Promise<void> {
  removalRequested = true;
  removalJob ??= (async () => {
    try {
      while (removalRequested) {
        removalRequested = false;
        const database = await getDatabase();
        const sources = await database.getAllAsync<{ id: string }>("SELECT id FROM playlists WHERE sync_status = 'deleting'");
        const cleanup = await database.getFirstAsync("SELECT 1 FROM pending_cleanups WHERE task = 'orphan-identities'");
        const unindexed = await database.getFirstAsync(`SELECT 1 FROM pending_cleanups WHERE task LIKE '${INDEX_TASK}%'`);
        const compaction = await database.getFirstAsync("SELECT 1 FROM pending_cleanups WHERE task = 'compact-records'");
        if (!sources.length && !cleanup && !unindexed && !compaction) continue;
        const writer = await openBatchWriter();
        try {
          if (unindexed) await writer.transaction(async (connection) => { await restoreIndexes(connection); });
          for (const { id } of sources) await deleteSourceRows(writer, id);
          if (sources.length || cleanup) await deleteOrphanIdentities(writer);
          if (compaction) await compactStoredRecords(writer);
          if (sources.length || cleanup || compaction) await releaseFreePages((task) => writer.transaction(task), backgroundTurn);
        } finally {
          await writer.close();
        }
      }
    } finally {
      removalJob = null;
    }
  })();
  return removalJob;
}

async function deleteSourceRows(writer: Writer, id: string) {
  const startedAt = Date.now();
  const stats = { rows: 0, transactions: 0, longestMs: 0 };
  for (const [table, rows] of OWNED_ROWS) {
    let unindexed = false;
    if (UNINDEXED_REMOVAL.has(table)) {
      await writer.transaction(async (database) => {
        if (!await otherSource(database, id)) unindexed = await dropIndexes(database, table);
      });
    }
    await inBatches(writer, stats, { first: 1000, min: 500, max: 64_000 }, async (database, size) => {
      // A source added meanwhile: its import and its screens need the indexes.
      if (unindexed && await otherSource(database, id)) {
        await restoreIndexes(database);
        unindexed = false;
      }
      return (await database.runAsync(`DELETE FROM ${table} WHERE rowid IN (${rows} LIMIT ${size})`, id)).changes;
    });
    if (unindexed) await writer.transaction(async (database) => { await restoreIndexes(database); });
    if (table === 'aggregation_sources') perfMark('removal-catalog', startedAt, stats);
  }
  await writer.transaction(async (database) => {
    await database.runAsync("DELETE FROM playlists WHERE id = ? AND sync_status = 'deleting'", id);
    await database.runAsync('DELETE FROM catalog_snapshots');
    await database.runAsync("INSERT OR IGNORE INTO pending_cleanups(task) VALUES ('orphan-identities')");
  });
  void liveCatalogSnapshot.forget();
  perfMark('removal-done', startedAt, stats);
}

async function otherSource(database: Connection, id: string) {
  return Boolean(await database.getFirstAsync('SELECT 1 AS found FROM playlists WHERE id <> ? LIMIT 1', id));
}

/** Drops the secondary indexes of `table`, each recorded first so it is built again. */
async function dropIndexes(database: Connection, table: string) {
  // sqlite_master keeps each statement without its IF NOT EXISTS.
  const indexes = await database.getAllAsync<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql LIKE 'CREATE INDEX %'", table);
  for (const { name, sql } of indexes) {
    await database.runAsync('INSERT OR IGNORE INTO pending_cleanups(task) VALUES (?)', INDEX_TASK + sql.replace(/^CREATE INDEX /, 'CREATE INDEX IF NOT EXISTS '));
    await database.execAsync(`DROP INDEX "${name}"`);
  }
  return indexes.length > 0;
}

/** Builds the indexes a removal dropped: on the rows left, none when the removal is complete. */
async function restoreIndexes(database: Connection) {
  const pending = await database.getAllAsync<{ task: string }>(`SELECT task FROM pending_cleanups WHERE task LIKE '${INDEX_TASK}%'`);
  for (const { task } of pending) {
    await database.execAsync(task.slice(INDEX_TASK.length));
    await database.runAsync('DELETE FROM pending_cleanups WHERE task = ?', task);
  }
}

/**
 * Runs `step` in transactions of `size` items until a step deletes fewer: each transaction aims at the
 * budget, commit included, and the size follows the device. Tiny batches cost far more in total.
 */
async function inBatches(writer: Writer, stats: Stats, sizes: { first: number; min: number; max: number }, step: (database: Connection, size: number) => Promise<number>) {
  let size = sizes.first;
  for (;;) {
    await backgroundTurn();
    const batch = size;
    let deleted = 0;
    let started = 0;
    await writer.transaction(async (database) => {
      started = Date.now();
      deleted = await step(database, batch);
    });
    // From the start of the transaction to its commit: a wait behind an import must not shrink the
    // next batch, and the commit writes most of the pages.
    const elapsed = Date.now() - started;
    if (elapsed < REMOVAL_BUDGET_MS / 2) size = Math.min(batch * 2, sizes.max);
    else if (elapsed > REMOVAL_BUDGET_MS) size = Math.max(batch >> 1, sizes.min);
    stats.rows += deleted;
    stats.transactions++;
    stats.longestMs = Math.max(stats.longestMs, elapsed);
    if (deleted < batch) return;
  }
}

// An identity nothing points to any more: no catalog source, no child (the series of M3U episodes has
// none of its own), and nothing the user gave it (favorite, resume point, correction).
const ORPHAN_IDENTITY = `NOT EXISTS (SELECT 1 FROM aggregation_sources s WHERE s.canonical_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM canonical_contents child WHERE child.parent_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM canonical_overrides o WHERE o.canonical_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM canonical_user_state u WHERE u.canonical_id = c.id AND (u.is_favorite = 1 OR u.position IS NOT NULL))`;

/**
 * Deletes the catalog identities a removed source leaves behind. They are never shown (no source), but
 * every new title was compared with them: re-importing a removed catalog made 161k merge proposals and
 * took its indexing from 402 s to 1376 s on the emulator. Series go once their episodes are gone.
 */
async function deleteOrphanIdentities(writer: Writer) {
  const startedAt = Date.now();
  const stats: Stats = { rows: 0, transactions: 0, longestMs: 0 };
  let deleted = 0;
  for (;;) {
    const database = await getDatabase();
    // In key order: each batch then touches neighbouring index pages.
    const ids = (await database.getAllAsync<{ id: string }>(`SELECT c.id FROM canonical_contents c WHERE ${ORPHAN_IDENTITY} ORDER BY c.id`)).map((row) => row.id);
    let offset = 0;
    let deletedThisPass = 0;
    await inBatches(writer, stats, { first: 500, min: 250, max: 4000 }, async (connection, size) => {
      const chunk = ids.slice(offset, offset + size);
      offset += chunk.length;
      if (!chunk.length) return 0;
      // Again inside the transaction: the aggregation may have given one a source since the scan.
      const gone = (await connection.getAllAsync<{ id: string }>(`SELECT c.id FROM canonical_contents c WHERE c.id IN (${chunk.map(() => '?').join(',')}) AND ${ORPHAN_IDENTITY}`, ...chunk)).map((row) => row.id);
      if (gone.length) {
        const marks = gone.map(() => '?').join(',');
        for (const table of ['canonical_assignments', 'canonical_external_ids', 'canonical_aliases', 'canonical_user_state', 'search_documents']) {
          await connection.runAsync(`DELETE FROM ${table} WHERE canonical_id IN (${marks})`, ...gone);
        }
        await connection.runAsync(`DELETE FROM canonical_contents WHERE id IN (${marks})`, ...gone);
        deletedThisPass += gone.length;
        deleted += gone.length;
      }
      return chunk.length;
    });
    if (!deletedThisPass) break;
  }
  await deleteOrphanSearchTerms(writer, stats);
  await writer.transaction(async (database) => {
    await database.runAsync("DELETE FROM pending_cleanups WHERE task = 'orphan-identities'");
  });
  if (deleted) perfMark('removal-identities', startedAt, { deleted, transactions: stats.transactions, longestMs: stats.longestMs });
}

/**
 * Words whose document no longer has an identity, in index order: the words of one document are spread over
 * the whole index, so deleting them document by document rewrote most of it at every commit (99 s instead of
 * 11 s on PC for 203k identities). Documents of identities deleted otherwise go first.
 */
async function deleteOrphanSearchTerms(writer: Writer, stats: Stats) {
  await writer.transaction(async (connection) => {
    await connection.runAsync('DELETE FROM search_documents WHERE NOT EXISTS (SELECT 1 FROM canonical_contents c WHERE c.id = search_documents.canonical_id)');
  });
  let after: [string, number] = ['', -1];
  let done = false;
  await inBatches(writer, stats, { first: 20_000, min: 5000, max: 500_000 }, async (connection, size) => {
    if (done) return 0;
    const last = await connection.getFirstAsync<{ term: string; doc: number }>(
      'SELECT term, doc FROM search_terms WHERE (term, doc) > (?, ?) ORDER BY term, doc LIMIT 1 OFFSET ?', ...after, size - 1);
    const upper: [string, number] | null = last ? [last.term, last.doc] : null;
    await connection.runAsync(`DELETE FROM search_terms WHERE (term, doc) > (?, ?)${upper ? ' AND (term, doc) <= (?, ?)' : ''}
      AND NOT EXISTS (SELECT 1 FROM search_documents d WHERE d.doc = search_terms.doc)`, ...after, ...(upper ?? []));
    if (!upper) {
      done = true;
      return 0;
    }
    after = upper;
    // The size of the window read, so the batch size follows the device.
    return size;
  });
}

/** Provider records rewritten per statement (two parameters each). */
const COMPACTED_PER_STATEMENT = 400;

/**
 * Trims what databases written before V38 keep and nothing reads: provider records down to
 * `PROVIDER_PAYLOAD_FIELDS`, identities without `UNSTORED_EVIDENCE`. In rowid order, a batch per transaction.
 * What classification and the screens read does not change: the payload trigger stays quiet
 * (`storage_compaction`) and so do the presentation clocks (`aggregation_bulk`), set inside each transaction only.
 */
export async function compactStoredRecords(writer: Writer) {
  const startedAt = Date.now();
  const stats: Stats = { rows: 0, transactions: 0, longestMs: 0 };
  let after = 0;
  await inBatches(writer, stats, { first: 1000, min: 250, max: 8000 }, async (connection, size) => {
    const rows = await connection.getAllAsync<{ rid: number; payload: string }>('SELECT rowid AS rid, payload FROM aggregation_payloads WHERE rowid > ? ORDER BY rowid LIMIT ?', after, size);
    if (!rows.length) return 0;
    after = rows.at(-1)!.rid;
    const changed: [number, string][] = [];
    for (const row of rows) {
      let trimmed: string;
      try { trimmed = JSON.stringify(providerPayload(JSON.parse(row.payload))); } catch { continue; }
      if (trimmed !== row.payload) changed.push([row.rid, trimmed]);
    }
    if (changed.length) {
      await connection.runAsync('UPDATE storage_compaction SET active = 1 WHERE id = 1');
      for (let at = 0; at < changed.length; at += COMPACTED_PER_STATEMENT) {
        const part = changed.slice(at, at + COMPACTED_PER_STATEMENT);
        await connection.runAsync(`UPDATE aggregation_payloads SET payload = v.column2 FROM (VALUES ${part.map(() => '(?, ?)').join(',')}) AS v WHERE aggregation_payloads.rowid = v.column1`, ...part.flat());
      }
      await connection.runAsync('UPDATE storage_compaction SET active = 0 WHERE id = 1');
    }
    return rows.length;
  });
  const paths = UNSTORED_EVIDENCE.map((field) => `'$.metadata.${field}'`);
  let identity = 0;
  await inBatches(writer, stats, { first: 2000, min: 500, max: 16_000 }, async (connection, size) => {
    const last = await connection.getFirstAsync<{ rid: number }>('SELECT rowid AS rid FROM canonical_contents WHERE rowid > ? ORDER BY rowid LIMIT 1 OFFSET ?', identity, size - 1);
    const upper = last?.rid ?? null;
    await connection.runAsync('UPDATE aggregation_bulk SET active = 1 WHERE id = 1');
    await connection.runAsync(`UPDATE canonical_contents SET metadata_json = json_remove(metadata_json, ${paths.join(', ')})
      WHERE rowid > ?${upper === null ? '' : ' AND rowid <= ?'} AND json_valid(metadata_json) AND (${paths.map((path) => `json_type(metadata_json, ${path}) IS NOT NULL`).join(' OR ')})`, identity, ...(upper === null ? [] : [upper]));
    await connection.runAsync('UPDATE aggregation_bulk SET active = 0 WHERE id = 1');
    if (upper === null) return 0;
    identity = upper;
    return size;
  });
  await writer.transaction(async (connection) => {
    await connection.runAsync("DELETE FROM pending_cleanups WHERE task = 'compact-records'");
  });
  perfMark('compaction', startedAt, stats);
}
