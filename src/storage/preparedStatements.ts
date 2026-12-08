import type { SQLiteDatabase, SQLiteStatement } from './sqliteTypes';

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

type BindValue = string | number | null;
/**
 * Multi-row INSERT: one native call per chunk instead of one per row. Rows are
 * written in order inside the caller's transaction, so a failure still aborts it.
 * Rows are built chunk by chunk to keep large catalogs out of the JS heap.
 * 4,000 bound parameters per statement stays far below SQLite's 32,766 limit.
 */
export async function insertRows<T>(database: SQLiteDatabase, head: string, items: readonly T[], toRow: (item: T) => readonly BindValue[], tail = '', maxParameters = 4000): Promise<void> {
  if (!items.length) return;
  const width = toRow(items[0]!).length;
  const size = Math.max(1, Math.floor(maxParameters / width));
  const tuple = `(${new Array(width).fill('?').join(',')})`;
  const statementFor = (count: number) => `${head} VALUES ${new Array(count).fill(tuple).join(',')} ${tail}`;
  const remainder = items.length % size;
  const queries = [statementFor(Math.min(size, items.length)), ...(remainder && items.length > size ? [statementFor(remainder)] : [])];
  await withPreparedStatements(database, queries, async ([full, last]) => {
    for (let index = 0; index < items.length; index += size) {
      const values: BindValue[] = [];
      const end = Math.min(items.length, index + size);
      for (let item = index; item < end; item++) values.push(...toRow(items[item]!));
      await (end - index === size || !last ? full! : last).executeAsync(...values);
    }
  });
}
