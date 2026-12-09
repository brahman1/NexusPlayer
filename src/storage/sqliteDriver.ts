import * as SQLite from 'expo-sqlite';
import type { OpenDatabase, SQLiteDatabase } from './sqliteTypes';

export type { SQLiteDatabase, SQLiteStatement } from './sqliteTypes';

/** The web: expo-sqlite, until the Rust core runs there in WebAssembly. Android and Apple use the core. */
export const openDatabaseAsync: OpenDatabase = (name, options) =>
  SQLite.openDatabaseAsync(name, options) as unknown as Promise<SQLiteDatabase>;
