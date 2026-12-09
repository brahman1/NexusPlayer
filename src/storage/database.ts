import { openDatabaseAsync, type SQLiteDatabase } from './sqliteDriver';
import { coordinateDatabaseWrites, enqueueDatabaseWrite, WRITE_CONNECTION_PRAGMAS } from './databaseWrites';

import { categoryDisplayName, categorySortKey, channelDisplayName, episodeDisplayName, inferChannelMetadata, mediaDisplayName, naturalSortKey, type CategoryKind } from '../services/channelPresentation';
import { DATABASE_VERSION, migrationV1, migrationV2, migrationV3, migrationV4, migrationV5, migrationV6, migrationV7, migrationV8, migrationV9, migrationV10, migrationV11, migrationV12, migrationV13, migrationV14, migrationV15, migrationV16, migrationV17, migrationV18, migrationV19, migrationV20, migrationV21, migrationV22, migrationV23, migrationV24, migrationV25, migrationV26, migrationV27, migrationV28, migrationV29, migrationV30, migrationV31, migrationV32, migrationV33, migrationV34, migrationV35, migrationV36, migrationV37, migrationV38 } from './migrations';
import { purgeOrphanRows } from './orphanRows';
import { translate } from '../i18n';

const DATABASE_NAME = 'nexusplayer.db';

let databasePromise: Promise<SQLiteDatabase> | null = null;

async function backfillPresentationNames(database: SQLiteDatabase) {
  const [categories, channels] = await Promise.all([
    database.getAllAsync<{ id: string; name: string; kind: CategoryKind }>('SELECT id, name, kind FROM categories'),
    database.getAllAsync<{ id: string; name: string; language: string | null; country: string | null; category_name: string | null }>(`SELECT ch.id, ch.name, ch.language, ch.country, c.name AS category_name FROM channels ch LEFT JOIN categories c ON c.id = ch.category_id`),
  ]);
  const categoryStatement = await database.prepareAsync('UPDATE categories SET display_name = ?, sort_name = ? WHERE id = ?');
  const channelStatement = await database.prepareAsync('UPDATE channels SET display_name = ?, sort_name = ?, language = ?, country = ? WHERE id = ?');
  try {
    for (const category of categories) {
      await categoryStatement.executeAsync(categoryDisplayName(category.name, category.kind), categorySortKey(category.name, category.kind), category.id);
    }
    for (const channel of channels) {
      const displayName = channelDisplayName(channel.name);
      const metadata = inferChannelMetadata(channel.name, channel.category_name ?? '', channel.language, channel.country);
      await channelStatement.executeAsync(displayName, naturalSortKey(displayName), metadata.language, metadata.country, channel.id);
    }
  } finally {
    await categoryStatement.finalizeAsync();
    await channelStatement.finalizeAsync();
  }
}

async function backfillMediaPresentationNames(database: SQLiteDatabase) {
  const [movies, series, episodes] = await Promise.all([
    database.getAllAsync<{ id: string; name: string }>('SELECT id, name FROM movies'),
    database.getAllAsync<{ id: string; name: string }>('SELECT id, name FROM series'),
    database.getAllAsync<{ id: string; name: string; season_number: number; episode_number: number }>('SELECT id, name, season_number, episode_number FROM episodes'),
  ]);
  const movieStatement = await database.prepareAsync('UPDATE movies SET display_name = ?, sort_name = ? WHERE id = ?');
  const seriesStatement = await database.prepareAsync('UPDATE series SET display_name = ?, sort_name = ? WHERE id = ?');
  const episodeStatement = await database.prepareAsync('UPDATE episodes SET display_name = ?, sort_name = ? WHERE id = ?');
  try {
    for (const item of movies) {
      const name = mediaDisplayName(item.name);
      await movieStatement.executeAsync(name, naturalSortKey(name), item.id);
    }
    for (const item of series) {
      const name = mediaDisplayName(item.name);
      await seriesStatement.executeAsync(name, naturalSortKey(name), item.id);
    }
    for (const item of episodes) {
      const name = episodeDisplayName(item.name, item.season_number, item.episode_number);
      await episodeStatement.executeAsync(name, naturalSortKey(name), item.id);
    }
  } finally {
    await Promise.all([movieStatement.finalizeAsync(), seriesStatement.finalizeAsync(), episodeStatement.finalizeAsync()]);
  }
}

async function migrate(database: SQLiteDatabase) {
  const row = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const currentVersion = row?.user_version ?? 0;

  if (currentVersion > DATABASE_VERSION) {
    throw new Error(
      translate(`La base locale utilise une version plus récente (${currentVersion}) que l’application (${DATABASE_VERSION}).`, `The local database uses a newer version (${currentVersion}) than the application (${DATABASE_VERSION}).`),
    );
  }

  if (currentVersion < 1) {
    // A new database gives the pages a large deletion frees back to the system (`releaseFreePages`): a first
    // import drops its staging tables and a removed source hundreds of MB. Only possible before the first table.
    await database.execAsync('PRAGMA auto_vacuum = INCREMENTAL');
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV1);
      await database.execAsync('PRAGMA user_version = 1');
    });
  }

  if (currentVersion < 2) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV2);
      await database.execAsync('PRAGMA user_version = 2');
    });
  }

  if (currentVersion < 3) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV3);
      await database.execAsync('PRAGMA user_version = 3');
    });
  }

  if (currentVersion < 4) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV4);
      await database.execAsync('PRAGMA user_version = 4');
    });
  }

  if (currentVersion < 5) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV5);
      await database.execAsync('PRAGMA user_version = 5');
    });
  }

  if (currentVersion < 6) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV6);
      await backfillPresentationNames(database);
      await database.execAsync('PRAGMA user_version = 6');
    });
  }

  if (currentVersion < 7) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV7);
      await database.execAsync('PRAGMA user_version = 7');
    });
  }


  if (currentVersion < 8) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV8);
      await backfillMediaPresentationNames(database);
      await database.execAsync('PRAGMA user_version = 8');
    });
  }

  if (currentVersion < 9) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV9);
      await database.execAsync('PRAGMA user_version = 9');
    });
  }

  if (currentVersion < 10) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV10);
      // Existing display names remain usable. Rewriting a large provider catalog
      // row by row here can block startup for minutes; regular source syncs refresh
      // presentation metadata without making the migration path user-visible.
      await database.execAsync('PRAGMA user_version = 10');
    });
  }

  if (currentVersion < 11) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV11);
      await database.execAsync('PRAGMA user_version = 11');
    });
  }

  if (currentVersion < 12) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV12);
      await database.execAsync('PRAGMA user_version = 12');
    });
  }
  if (currentVersion < 13) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV13);
      await database.execAsync('PRAGMA user_version = 13');
    });
  }
  if (currentVersion < 14) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV14);
      await database.execAsync('PRAGMA user_version = 14');
    });
  }
  if (currentVersion < 15) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV15);
      await database.execAsync('PRAGMA user_version = 15');
    });
  }
  if (currentVersion < 16) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV16);
      await database.execAsync('PRAGMA user_version = 16');
    });
  }
  if (currentVersion < 17) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV17);
      await database.execAsync('PRAGMA user_version = 17');
    });
  }
  if (currentVersion < 18) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV18);
      await database.execAsync('PRAGMA user_version = 18');
    });
  }
  if (currentVersion < 19) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV19);
      await database.execAsync('PRAGMA user_version = 19');
    });
  }
  if (currentVersion < 20) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV20);
      await database.execAsync('PRAGMA user_version = 20');
    });
  }
  if (currentVersion < 21) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV21);
      await database.execAsync('PRAGMA user_version = 21');
    });
  }
  if (currentVersion < 22) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV22);
      await database.execAsync('PRAGMA user_version = 22');
    });
  }
  if (currentVersion < 23) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV23);
      await database.execAsync('PRAGMA user_version = 23');
    });
  }
  if (currentVersion < 24) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV24);
      await database.execAsync('PRAGMA user_version = 24');
    });
  }
  if (currentVersion < 25) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV25);
      await database.execAsync('PRAGMA user_version = 25');
    });
  }
  if (currentVersion < 26) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV26);
      await purgeOrphanRows(database);
      await database.execAsync('PRAGMA user_version = 26');
    });
  }
  if (currentVersion < 27) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV27);
      await database.execAsync('PRAGMA user_version = 27');
    });
  }
  if (currentVersion < 28) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV28);
      await database.execAsync('PRAGMA user_version = 28');
    });
  }
  if (currentVersion < 29) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV29);
      await database.execAsync('PRAGMA user_version = 29');
    });
  }
  if (currentVersion < 30) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV30);
      await database.execAsync('PRAGMA user_version = 30');
    });
  }
  if (currentVersion < 31) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV31);
      await database.execAsync('PRAGMA user_version = 31');
    });
  }
  if (currentVersion < 32) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV32);
      await database.execAsync('PRAGMA user_version = 32');
    });
  }
  if (currentVersion < 33) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV33);
      await database.execAsync('PRAGMA user_version = 33');
    });
  }
  if (currentVersion < 34) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV34);
      await database.execAsync('PRAGMA user_version = 34');
    });
  }
  if (currentVersion < 35) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV35);
      await database.execAsync('PRAGMA user_version = 35');
    });
  }
  if (currentVersion < 36) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV36);
      await database.execAsync('PRAGMA user_version = 36');
    });
  }
  if (currentVersion < 37) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV37);
      await database.execAsync('PRAGMA user_version = 37');
    });
  }
  if (currentVersion < 38) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrationV38);
      await database.execAsync('PRAGMA user_version = 38');
    });
  }
}

export async function getDatabase() {
  if (!databasePromise) {
    databasePromise = openDatabaseAsync(DATABASE_NAME)
      .then(async (database) => {
        // journal_mode cannot be changed while a migration transaction is active.
        // WAL + synchronous=NORMAL stays crash-safe (only the last commits can be lost on power cut)
        // and avoids an fsync per transaction during large catalog imports.
        await database.execAsync(`PRAGMA journal_mode = WAL; ${WRITE_CONNECTION_PRAGMAS}`);
        await migrate(database);
        // A process can be killed during a refresh. At database open there are
        // no running imports yet; release abandoned locks without deleting data.
        await database.runAsync("UPDATE playlists SET sync_status = 'idle' WHERE sync_status = 'syncing'");
        // Exclusive transactions get their own connection, with the same settings as this one.
        return coordinateDatabaseWrites(database, () => openDatabaseAsync(DATABASE_NAME, { useNewConnection: true }));
      })
      .catch((error: unknown) => {
        databasePromise = null;
        throw error;
      });
  }

  return databasePromise;
}

/**
 * Dedicated connection for a long batch job (catalog aggregation). Exclusive transactions open a new
 * connection each: cold page cache, schema parsed again and default PRAGMAs (an fsync per commit).
 * One connection per job keeps the main connection's settings, foreign keys included, and each
 * transaction still goes through the application's single writer queue.
 */
export async function openBatchWriter() {
  await getDatabase();
  const connection = await openDatabaseAsync(DATABASE_NAME, { useNewConnection: true });
  await connection.execAsync(WRITE_CONNECTION_PRAGMAS);
  return {
    transaction: (task: (database: SQLiteDatabase) => Promise<void>) => enqueueDatabaseWrite(() => connection.withTransactionAsync(() => task(connection))),
    close: () => connection.closeAsync(),
    /** Android: the Rust core holds this connection and runs the classification pass on it (`core/src/aggregate.rs`). */
    aggregation: connection.startAggregation && connection.prepareAggregation && connection.aggregateBatch ? {
      start: (options: string) => connection.startAggregation!(options),
      /** Outside any transaction: reads and normalizes the page after `cursor`, which `aggregateBatch` then writes. */
      prepare: (cursor: string) => connection.prepareAggregation!(cursor),
    } : null,
  };
}

export async function initializeDatabase() {
  await getDatabase();
}
