import { getDatabase } from './database';

/**
 * Indexes of the catalog rows: movies still to read (newest first), titles by date added and by rating,
 * and titles without their spaces (a search for `spiderman` finds `Spider-Man`).
 * Built on first use, in the background: seconds on a large catalog, so not in a migration, where they
 * held the first start after the update. Without them each row read every title of the catalog (90 s
 * on a TV emulator).
 */
let indexed: Promise<void> | null = null;
export const JOINED_TITLE_INDEX = 'canonical_joined_title';
const CATALOG_INDEXES = `CREATE INDEX IF NOT EXISTS idx_movies_details_pending ON movies(added_at DESC, id) WHERE genre IS NULL;
  CREATE INDEX IF NOT EXISTS idx_movies_added ON movies(added_at);
  CREATE INDEX IF NOT EXISTS idx_movies_rating ON movies(rating);
  CREATE INDEX IF NOT EXISTS idx_series_added ON series(added_at);
  CREATE INDEX IF NOT EXISTS idx_series_rating ON series(rating);
  CREATE INDEX IF NOT EXISTS ${JOINED_TITLE_INDEX} ON canonical_contents(replace(search_key, ' ', ''));`;
export async function ensureCatalogIndexes() {
  indexed ??= getDatabase().then((database) => database.execAsync(CATALOG_INDEXES)).catch((error) => { indexed = null; throw error; });
  return indexed;
}
