// The app's SQLite connections in tests: Node's SQLite on a real file or in memory, behind the
// subset of the expo-sqlite API the app uses. One copy, so a change of database engine changes
// the tests' connection in one place.
import * as migrations from '../storage/migrations';

export type Sqlite = {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): { changes: number | bigint } };
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string, options?: { enableForeignKeyConstraints?: boolean }) => Sqlite };
/* eslint-enable @typescript-eslint/no-require-imports */

/** Like expo-sqlite's connections: foreign keys off until a PRAGMA turns them on (Node's are on by default). */
export function openSqlite(file = ':memory:', foreignKeys = false) {
  return new DatabaseSync(file, { enableForeignKeyConstraints: foreignKeys });
}

/** Every migration, in order, as the app applies them on first launch. */
export function migrate(db: Sqlite) {
  for (let version = 1; version <= migrations.DATABASE_VERSION; version++) db.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
}

/** `onCall` sees each call that would cross to native SQLite (reads, runs, prepared executions). */
export function sqliteConnection(db: Sqlite, onCall: () => void = () => {}) {
  return {
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: async (sql: string, ...params: unknown[]) => { onCall(); return { changes: Number(db.prepare(sql).run(...params).changes) }; },
    getAllAsync: async (sql: string, ...params: unknown[]) => { onCall(); return db.prepare(sql).all(...params); },
    getFirstAsync: async (sql: string, ...params: unknown[]) => { onCall(); return db.prepare(sql).get(...params) ?? null; },
    prepareAsync: async (sql: string) => {
      const statement = db.prepare(sql);
      return { executeAsync: async (...params: unknown[]) => { onCall(); return statement.run(...params); }, finalizeAsync: async () => undefined };
    },
    withTransactionAsync: async (task: () => Promise<void>) => {
      db.exec('BEGIN');
      try { await task(); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    closeAsync: async () => db.close(),
  };
}
