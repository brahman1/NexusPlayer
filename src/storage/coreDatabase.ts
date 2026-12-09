import { openDatabase, type DatabaseLike, type M3uReaderLike, type XmltvReaderLike, type XtreamSectionReaderLike } from 'nexus-core';
import type { SQLiteBindParams, SQLiteDatabase, SQLiteRunResult, SQLiteStatement } from './sqliteTypes';

// SQLite in the Rust core, which replaces expo-sqlite on the same file (Android, iOS and Apple TV: see
// `sqliteDriver.android.ts` and `sqliteDriver.ios.ts`). Each connection is a thread of the core; rows come back as one
// JSON text per call.

/** Parameters as the core reads them: a JSON list (`undefined` and `NaN` become null, as expo-sqlite binds them). */
function encode(params: SQLiteBindParams) {
  const list = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
  return list.length ? JSON.stringify(list, (_key, value: unknown) => (value === undefined ? null : value)) : '[]';
}

/** The file `SQLite/<name>` in a folder given as a `file://` URI, where expo-sqlite kept it. */
export function databasePath(name: string, folderUri: string) {
  const folder = decodeURI(folderUri.replace(/^file:\/\//, '')).replace(/\/?$/, '/');
  return `${folder}SQLite/${name}`;
}

export class CoreDatabase implements SQLiteDatabase {
  constructor(private readonly connection: DatabaseLike, private readonly open: () => Promise<SQLiteDatabase>) {}

  execAsync(sql: string) {
    return this.connection.exec(sql);
  }

  async runAsync(sql: string, ...params: SQLiteBindParams): Promise<SQLiteRunResult> {
    const result = await this.connection.run(sql, encode(params));
    return { changes: result.changes, lastInsertRowId: result.lastInsertRowId };
  }

  async getAllAsync<T>(sql: string, ...params: SQLiteBindParams) {
    return JSON.parse(await this.connection.query(sql, encode(params))) as T[];
  }

  async getFirstAsync<T>(sql: string, ...params: SQLiteBindParams) {
    return JSON.parse(await this.connection.queryFirst(sql, encode(params))) as T | null;
  }

  /** The core keeps the statement prepared (by its text) until it is finalized. */
  async prepareAsync(sql: string): Promise<SQLiteStatement> {
    await this.connection.prepare(sql);
    let finalized = false;
    return {
      executeAsync: (...params) => this.runAsync(sql, ...params),
      finalizeAsync: async () => {
        if (finalized) return;
        finalized = true;
        await this.connection.finalize(sql);
      },
    };
  }

  async withTransactionAsync(task: () => Promise<void>) {
    await this.execAsync('BEGIN');
    try {
      await task();
      await this.execAsync('COMMIT');
    } catch (error) {
      // The task's error is the one to report, not a rollback's after a failed COMMIT.
      await this.execAsync('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  async withExclusiveTransactionAsync(task: (connection: SQLiteDatabase) => Promise<void>) {
    const connection = await this.open();
    try {
      await connection.withTransactionAsync(() => task(connection));
    } finally {
      await connection.closeAsync();
    }
  }

  closeAsync() {
    return this.connection.close();
  }

  storeXtreamSection(section: XtreamSectionReaderLike) {
    return this.connection.storeXtreamSection(section);
  }

  refreshXtreamCatalog(live: XtreamSectionReaderLike, movies: XtreamSectionReaderLike, series: XtreamSectionReaderLike) {
    return this.connection.refreshXtreamCatalog(live, movies, series);
  }

  storeM3u(playlist: M3uReaderLike) {
    return this.connection.storeM3u(playlist);
  }

  replaceM3u(playlist: M3uReaderLike) {
    return this.connection.replaceM3u(playlist);
  }

  startAggregation(options: string) {
    return this.connection.startAggregation(options);
  }

  prepareAggregation(cursor: string) {
    return this.connection.prepareAggregation(cursor);
  }

  aggregateBatch(cursor: string, epoch: number) {
    return this.connection.aggregateBatch(cursor, epoch);
  }

  stageSearchDocuments(after: string, limit: number) {
    return this.connection.stageSearchDocuments(after, limit);
  }

  storeGuideProgrammes(reader: XmltvReaderLike, playlistId: string, syncStamp: number) {
    return this.connection.storeGuideProgrammes(reader, playlistId, syncStamp);
  }
}

/** Opens the file at `path` in the core; each exclusive transaction opens another connection to it. */
export async function openCoreDatabase(path: string): Promise<SQLiteDatabase> {
  const open = async (): Promise<SQLiteDatabase> => new CoreDatabase(await openDatabase(path), open);
  return open();
}
