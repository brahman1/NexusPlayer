type Database = {
  getAllAsync<T>(sql: string, ...params: unknown[]): Promise<T[]>;
  runAsync(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
};
type ForeignKey = { id: number; seq: number; table: string; from: string; to: string | null; on_delete: string };

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

/**
 * Removes rows whose parent row no longer exists, as the schema's foreign keys would have: deleting a
 * source in a transaction whose connection had foreign keys off left its channels, titles, episodes and
 * catalog sources behind. `ON DELETE SET NULL` references are cleared; any other orphan row is deleted.
 * Repeats until stable, since removing a row can orphan the rows that reference it.
 */
export async function purgeOrphanRows(db: Database) {
  const tables = await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
  const keys: (ForeignKey & { child: string; parentKey: string })[] = [];
  for (const { name } of tables) {
    const declared = await db.getAllAsync<ForeignKey>(`PRAGMA foreign_key_list(${quote(name)})`);
    for (const key of declared) {
      // Composite keys are not used by this schema; a partial check would delete valid rows.
      if (declared.some((other) => other.id === key.id && other.seq !== 0)) continue;
      let parentKey = key.to;
      if (!parentKey) {
        const columns = await db.getAllAsync<{ name: string; pk: number }>(`PRAGMA table_info(${quote(key.table)})`);
        parentKey = columns.find((column) => column.pk === 1)?.name ?? 'rowid';
      }
      keys.push({ ...key, child: name, parentKey });
    }
  }
  let removed = 0;
  // Finish each removed source first: put it back, then delete it with foreign keys on, so SQLite runs the
  // cascades it skipped in its own order. Deleting each table's orphans is several times slower on a large
  // source (removing its folders first clears the folder of every title that is deleted next).
  const sourceKeys = keys.filter((key) => key.table === 'playlists' && key.on_delete === 'CASCADE');
  if (sourceKeys.length) {
    const missing = await db.getAllAsync<{ id: string }>(sourceKeys.map((key) => `SELECT DISTINCT ${quote(key.from)} AS id FROM ${quote(key.child)}
      WHERE ${quote(key.from)} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM playlists parent WHERE parent.${quote(key.parentKey)} = ${quote(key.child)}.${quote(key.from)})`).join(' UNION '));
    for (const { id } of missing) {
      await db.runAsync("INSERT INTO playlists(id, name, source_kind, created_at, updated_at) VALUES (?, '', '', '', '')", id);
      removed += (await db.runAsync('DELETE FROM playlists WHERE id = ?', id)).changes;
    }
  }
  for (let pass = 0; pass < 10; pass++) {
    let changes = 0;
    for (const key of keys) {
      const orphan = `${quote(key.from)} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${quote(key.table)} parent WHERE parent.${quote(key.parentKey)} = ${quote(key.child)}.${quote(key.from)})`;
      const result = key.on_delete === 'SET NULL'
        ? await db.runAsync(`UPDATE ${quote(key.child)} SET ${quote(key.from)} = NULL WHERE ${orphan}`)
        : await db.runAsync(`DELETE FROM ${quote(key.child)} WHERE ${orphan}`);
      changes += result.changes;
    }
    removed += changes;
    if (!changes) break;
  }
  return removed;
}
