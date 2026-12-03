import type { SQLiteDatabase, SQLiteStatement } from 'expo-sqlite';

/** Keep execution errors intact: sqlite3_finalize can repeat a failed step. */
export async function withPreparedStatements<T>(database: SQLiteDatabase, queries: readonly string[], task: (statements: SQLiteStatement[]) => Promise<T>): Promise<T> {
  const statements: SQLiteStatement[] = [];
  let failed = false;
  try {
    for (const query of queries) statements.push(await database.prepareAsync(query));
    return await task(statements);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    // Close sequentially on the native connection, including a partially prepared set.
    let closeError: unknown;
    for (const statement of statements) {
      try { await statement.finalizeAsync(); } catch (error) { closeError ??= error; }
    }
    if (!failed && closeError) throw closeError;
  }
}
