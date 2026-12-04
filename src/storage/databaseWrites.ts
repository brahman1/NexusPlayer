import type { SQLiteDatabase } from 'expo-sqlite';

// One writer for the application, including short UI updates. An exclusive
// SQLite connection alone does not serialize it with other connections.
let writer: Promise<unknown> = Promise.resolve();
export function enqueueDatabaseWrite<T>(task: () => Promise<T>): Promise<T> {
  const result = writer.then(task);
  writer = result.catch(() => undefined);
  return result;
}

// Settings of every write connection. Each connection starts with SQLite's defaults: foreign keys off,
// an fsync per commit and a 2 MB page cache (deleting a large source read the disk for seconds).
export const WRITE_CONNECTION_PRAGMAS = 'PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -16000; PRAGMA foreign_keys = ON;';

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

export function coordinateDatabaseWrites(database: SQLiteDatabase, openConnection?: () => Promise<SQLiteDatabase>): SQLiteDatabase {
  return new Proxy(database, {
    get(target, property) {
      if (property === 'withExclusiveTransactionAsync' && openConnection) {
        return (task: (connection: SQLiteDatabase) => Promise<void>) => enqueueDatabaseWrite(() => transactionOnOwnConnection(openConnection, task));
      }
      const value = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      if (property === 'runAsync' || property === 'execAsync' || property === 'withExclusiveTransactionAsync') {
        return (...args: unknown[]) => enqueueDatabaseWrite(() => value.apply(target, args));
      }
      return value.bind(target);
    },
  });
}
