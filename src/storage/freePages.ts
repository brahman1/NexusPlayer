import type { SQLiteDatabase } from './sqliteTypes';

/** Pages given back per transaction (8 MB): each one moves pages from the end of the file and holds the writer. */
const PAGES_PER_TRANSACTION = 2048;

/**
 * Gives the pages a large deletion freed back to the system (a dropped search index, a removed source, compacted
 * records), a few MB per transaction. Only databases created with `auto_vacuum = INCREMENTAL` (V38 onwards) can:
 * elsewhere the free pages stay in the file and the next writes reuse them. Returns how many were given back.
 */
export async function releaseFreePages(transaction: (task: (connection: SQLiteDatabase) => Promise<void>) => Promise<void>, pause: () => Promise<void> = async () => undefined) {
  let released = 0;
  for (;;) {
    let free = 0;
    await transaction(async (connection) => {
      const mode = await connection.getFirstAsync<{ auto_vacuum: number }>('PRAGMA auto_vacuum');
      if (mode?.auto_vacuum !== 2) return;
      free = (await connection.getFirstAsync<{ freelist_count: number }>('PRAGMA freelist_count'))?.freelist_count ?? 0;
      if (free) await connection.execAsync(`PRAGMA incremental_vacuum(${PAGES_PER_TRANSACTION})`);
    });
    if (!free) return released;
    released += Math.min(free, PAGES_PER_TRANSACTION);
    if (free <= PAGES_PER_TRANSACTION) return released;
    await pause();
  }
}
