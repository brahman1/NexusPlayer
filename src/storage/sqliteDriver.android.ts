import { Paths } from 'expo-file-system';
import { databasePath, openCoreDatabase } from './coreDatabase';
import type { OpenDatabase } from './sqliteTypes';

export type { SQLiteDatabase, SQLiteStatement } from './sqliteTypes';
export { CoreDatabase, databasePath } from './coreDatabase';

// Android: SQLite in the Rust core (`coreDatabase.ts`), on the file where expo-sqlite kept it (`files/SQLite/<name>`).
// expo-sqlite is left out of the Android build (`expo.autolinking.android.exclude`).

export const openDatabaseAsync: OpenDatabase = (name) => openCoreDatabase(databasePath(name, Paths.document.uri));
