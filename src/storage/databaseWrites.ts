import type { SQLiteDatabase } from './sqliteTypes';

// One writer for the application, including short UI updates. An exclusive
// SQLite connection alone does not serialize it with other connections.
let writer: Promise<unknown> = Promise.resolve();
let waiting = 0;
export function enqueueDatabaseWrite<T>(task: () => Promise<T>): Promise<T> {
  waiting++;
  const result = writer.then(() => { waiting--; return task(); });
  writer = result.catch(() => undefined);
  return result;
}
/** Writes queued behind the one running: a long job (the catalog's classification) ends its transaction early for them. */
export function waitingDatabaseWrites() {
  return waiting;
}

// Settings of every write connection. Each connection starts with SQLite's defaults: foreign keys off,
// an fsync per commit, a 2 MB page cache (deleting a large source read the disk for seconds) and no
// wait at all for a lock: a write that met another connection's write failed at once with
// « database is locked ». It now waits up to 5 s for the lock to be released. The journal is copied back
// into the database once it holds 8,192 pages (32 MB) rather than 1,000: a batch of the catalog's
// classification writes more than 1,000, so each commit copied all its pages back, and a page several batches
// touch in a row is now copied once.
export const WRITE_CONNECTION_PRAGMAS = 'PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -16000; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA wal_autocheckpoint = 8192;';

/**
 * Runs `task` in a transaction on a connection of its own. Foreign keys are a per-connection setting,
 * off by default: expo-sqlite's exclusive transaction opens a connection without them, so deleting a
 * source there left its channels, titles and catalog sources behind (`ON DELETE CASCADE` never ran).
 * The setting cannot change inside a transaction: it is set before `BEGIN`.
 */
export async function transactionOnOwnConnection(open: () => Promise<SQLiteDatabase>, task: (connection: SQLiteDatabase) => Promise<void>) {
  const connection = await open();
  try {
    await connection.execAsync(WRITE_CONNECTION_PRAGMAS);
    await connection.withTransactionAsync(() => task(connection));
  } finally {
    await connection.closeAsync();
  }
}

// A write that meets a read the same connection keeps open, after another connection committed, gets
// « database is locked » at once: SQLite's wait (busy_timeout) does not apply there. One statement is
// atomic, so it is tried again shortly, before a position to resume or a favorite is lost.
const LOCKED = /database is locked|SQLITE_BUSY/i;
const RETRY_DELAYS_MS = [50, 200, 600];
export async function retryWhenLocked<T>(write: () => Promise<T>, delays: readonly number[] = RETRY_DELAYS_MS): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await write();
    } catch (error) {
      if (attempt >= delays.length || !(error instanceof Error && LOCKED.test(`${error.message} ${String(error.cause ?? '')}`))) throw error;
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}

export function coordinateDatabaseWrites(database: SQLiteDatabase, openConnection?: () => Promise<SQLiteDatabase>): SQLiteDatabase {
  return new Proxy(database, {
    get(target, property) {
      if (property === 'withExclusiveTransactionAsync' && openConnection) {
        return (task: (connection: SQLiteDatabase) => Promise<void>) => enqueueDatabaseWrite(() => transactionOnOwnConnection(openConnection, task));
      }
      const value = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      if (property === 'runAsync') return (...args: unknown[]) => enqueueDatabaseWrite(() => retryWhenLocked(() => value.apply(target, args)));
      if (property === 'execAsync' || property === 'withExclusiveTransactionAsync') {
        return (...args: unknown[]) => enqueueDatabaseWrite(() => value.apply(target, args));
      }
      return value.bind(target);
    },
  });
}
