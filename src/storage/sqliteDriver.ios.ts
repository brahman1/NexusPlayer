import { Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { databasePath, openCoreDatabase } from './coreDatabase';
import type { OpenDatabase } from './sqliteTypes';

export type { SQLiteDatabase, SQLiteStatement } from './sqliteTypes';
export { CoreDatabase, databasePath } from './coreDatabase';

// iOS and Apple TV: SQLite in the Rust core (`coreDatabase.ts`), on the file where expo-sqlite kept it, so an
// installed app keeps its sources and settings. expo-sqlite is left out of the iOS build
// (`expo.autolinking.ios.exclude`): two copies of SQLite on one file ignore each other's locks.

/**
 * The folder holding `SQLite/`: Documents on iPhone and iPad; Caches on Apple TV, which has no lasting Documents
 * folder (expo-sqlite's `defaultDatabaseDirectory` makes the same choice). The system may empty Caches on a full Apple
 * TV: the sources are then imported again.
 */
export function databaseFolderUri(isTV = Platform.isTV) {
  return isTV ? Paths.cache.uri : Paths.document.uri;
}

export const openDatabaseAsync: OpenDatabase = (name) => openCoreDatabase(databasePath(name, databaseFolderUri()));
