import type { M3uChanges, M3uReaderLike, XmltvReaderLike, XtreamCatalogChanges, XtreamSectionReaderLike } from 'nexus-core';

// The part of expo-sqlite's API the app uses. Android runs it on the Rust core (`sqliteDriver.android.ts`); iOS and
// the web still run expo-sqlite (`sqliteDriver.ts`) until the core is built for them.
export type SQLiteBindValue = string | number | boolean | null;
/** Parameters one by one, or one list of them, as expo-sqlite accepts both. */
export type SQLiteBindParams = SQLiteBindValue[] | [readonly SQLiteBindValue[]];

export type SQLiteRunResult = { changes: number; lastInsertRowId: number };

export interface SQLiteStatement {
  executeAsync(...params: SQLiteBindParams): Promise<unknown>;
  finalizeAsync(): Promise<void>;
}

export interface SQLiteDatabase {
  /** One or more statements without parameters. */
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: SQLiteBindParams): Promise<SQLiteRunResult>;
  getAllAsync<T>(sql: string, ...params: SQLiteBindParams): Promise<T[]>;
  getFirstAsync<T>(sql: string, ...params: SQLiteBindParams): Promise<T | null>;
  prepareAsync(sql: string): Promise<SQLiteStatement>;
  /** `BEGIN`, the task, then `COMMIT`, or `ROLLBACK` if it failed. Other calls on the connection can interleave. */
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
  /** The task runs in a transaction on a connection of its own, which nothing else uses meanwhile. */
  withExclusiveTransactionAsync(task: (connection: SQLiteDatabase) => Promise<void>): Promise<void>;
  closeAsync(): Promise<void>;
  /** Android only: writes an Xtream section the Rust core read, on this connection; returns its entries. */
  storeXtreamSection?(section: XtreamSectionReaderLike): Promise<number>;
  /** Android only: refreshes an Xtream source from the three lists the core read, writing only what changed. */
  refreshXtreamCatalog?(live: XtreamSectionReaderLike, movies: XtreamSectionReaderLike, series: XtreamSectionReaderLike): Promise<XtreamCatalogChanges>;
  /** Android only: writes an M3U playlist the core read, after its source row; returns its channels. */
  storeM3u?(playlist: M3uReaderLike): Promise<number>;
  /** Android only: replaces a playlist's channels with those the core read, keeping favorites by address. */
  replaceM3u?(playlist: M3uReaderLike): Promise<M3uChanges>;
  /** Android only: starts the core's classification pass on this connection (`core/src/aggregate.rs`). */
  startAggregation?(options: string): Promise<void>;
  /** Android only: reads and normalizes the page after `cursor` of that pass, outside a transaction; what it found, as JSON. */
  prepareAggregation?(cursor: string): Promise<string>;
  /** Android only: one batch of that pass, in the open transaction; what it did, as JSON. */
  aggregateBatch?(cursor: string, epoch: number): Promise<string>;
  /** Android only: the search words of the identities after `after` (at most `limit`), staged in the open transaction (`core/src/search.rs`). */
  stageSearchDocuments?(after: string, limit: number): Promise<string>;
  /** Android: writes the guide programmes the core's reader kept since the last call (`guideReader.android.ts`). */
  storeGuideProgrammes?(reader: XmltvReaderLike, playlistId: string, syncStamp: number): Promise<number>;
}

/** Opens `name` in the app's database folder; `useNewConnection` gives a connection nothing else shares. */
export type OpenDatabase = (name: string, options?: { useNewConnection?: boolean }) => Promise<SQLiteDatabase>;
