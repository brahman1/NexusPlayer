import type { SQLiteDatabase } from 'expo-sqlite';

// One writer for the application, including short UI updates. An exclusive
// SQLite connection alone does not serialize it with other connections.
let writer: Promise<unknown> = Promise.resolve();
export function enqueueDatabaseWrite<T>(task: () => Promise<T>): Promise<T> {
  const result = writer.then(task);
  writer = result.catch(() => undefined);
  return result;
}

export function coordinateDatabaseWrites(database: SQLiteDatabase): SQLiteDatabase {
  return new Proxy(database, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      if (property === 'runAsync' || property === 'execAsync' || property === 'withExclusiveTransactionAsync') {
        return (...args: unknown[]) => enqueueDatabaseWrite(() => value.apply(target, args));
      }
      return value.bind(target);
    },
  });
}
