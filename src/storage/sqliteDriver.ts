import * as SQLite from 'expo-sqlite';
import type { OpenDatabase, SQLiteDatabase } from './sqliteTypes';

export type { SQLiteDatabase, SQLiteStatement } from './sqliteTypes';

/** iOS and the web: expo-sqlite, until the Rust core is built for them. */
export const openDatabaseAsync: OpenDatabase = (name, options) =>
  SQLite.openDatabaseAsync(name, options) as unknown as Promise<SQLiteDatabase>;
