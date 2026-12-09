export const DATABASE_VERSION = 38;
// V19: viewing history kept after a title is finished (Continue watching forgets it), keyed by the
// stable catalog ids like watch_progress so reindexing never loses it. Local suggestions learn from it.
export const migrationV19 = `
  CREATE TABLE IF NOT EXISTS watch_history (
    media_id TEXT NOT NULL, media_kind TEXT NOT NULL, watched_at TEXT NOT NULL,
    max_position REAL NOT NULL DEFAULT 0, duration REAL, completed INTEGER NOT NULL DEFAULT 0, plays INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (media_id, media_kind)
  );
  CREATE INDEX IF NOT EXISTS watch_history_recent ON watch_history(watched_at);
  INSERT OR IGNORE INTO watch_history(media_id, media_kind, watched_at, max_position, duration)
    SELECT media_id, media_kind, updated_at, position_seconds, duration_seconds FROM watch_progress;
`;
// V18: provider reference (Xtream `tmdb` field) of movie and series identities, to group their copies,
// and the audio language of each copy, to open the version in the app language by default.
export const migrationV18 = `
  ALTER TABLE canonical_contents ADD COLUMN provider_ref TEXT;
  ALTER TABLE aggregation_sources ADD COLUMN language TEXT;
  CREATE INDEX IF NOT EXISTS canonical_provider_ref ON canonical_contents(kind, provider_ref) WHERE provider_ref IS NOT NULL;
`;
// V17: an aggregation batch bumps the presentation clock once at commit instead of once per
// written row. `active` is only set inside the batch transaction, so a rollback clears it too.
export const migrationV17 = `
  CREATE TABLE IF NOT EXISTS aggregation_bulk (id INTEGER PRIMARY KEY CHECK (id = 1), active INTEGER NOT NULL DEFAULT 0);
  INSERT OR IGNORE INTO aggregation_bulk(id, active) VALUES (1, 0);
  DROP TRIGGER IF EXISTS canonical_changed;
  CREATE TRIGGER canonical_changed AFTER INSERT ON canonical_contents WHEN (SELECT active FROM aggregation_bulk WHERE id=1)=0 BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  DROP TRIGGER IF EXISTS canonical_updated;
  CREATE TRIGGER canonical_updated AFTER UPDATE ON canonical_contents WHEN (OLD.metadata_json IS NOT NEW.metadata_json OR OLD.status IS NOT NEW.status) AND (SELECT active FROM aggregation_bulk WHERE id=1)=0 BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  DROP TRIGGER IF EXISTS canonical_source_added;
  CREATE TRIGGER canonical_source_added AFTER INSERT ON aggregation_sources WHEN (SELECT active FROM aggregation_bulk WHERE id=1)=0 BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  DROP TRIGGER IF EXISTS canonical_source_updated;
  CREATE TRIGGER canonical_source_updated AFTER UPDATE ON aggregation_sources WHEN (OLD.canonical_id IS NOT NEW.canonical_id OR OLD.available IS NOT NEW.available OR OLD.priority IS NOT NEW.priority) AND (SELECT active FROM aggregation_bulk WHERE id=1)=0 BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  DROP TRIGGER IF EXISTS canonical_assignment_added;
  CREATE TRIGGER canonical_assignment_added AFTER INSERT ON canonical_assignments WHEN (SELECT active FROM aggregation_bulk WHERE id=1)=0 BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  DROP TRIGGER IF EXISTS canonical_assignment_removed;
  CREATE TRIGGER canonical_assignment_removed AFTER DELETE ON canonical_assignments WHEN (SELECT active FROM aggregation_bulk WHERE id=1)=0 BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
`;
// V16: lookups used once per aggregation batch instead of once per row.
export const migrationV16 = `
  CREATE INDEX IF NOT EXISTS canonical_verified ON canonical_contents(id) WHERE status='verified';
  CREATE INDEX IF NOT EXISTS aggregation_payload_legacy ON aggregation_payloads(legacy_id, kind);
`;

// Additive identity layer. The playback tables and their IDs remain intact.
export const migrationV15 = `
  CREATE TABLE IF NOT EXISTS canonical_contents (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, search_key TEXT NOT NULL,
    release_year INTEGER, parent_id TEXT, season_number INTEGER, episode_number INTEGER, episode_end INTEGER,
    metadata_json TEXT NOT NULL, status TEXT NOT NULL, adult INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS canonical_kind_title ON canonical_contents(kind, search_key, release_year);
  CREATE INDEX IF NOT EXISTS canonical_parent ON canonical_contents(parent_id, season_number, episode_number);
  CREATE TABLE IF NOT EXISTS aggregation_sources (
    id TEXT PRIMARY KEY, playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    origin_kind TEXT NOT NULL, origin_id TEXT NOT NULL, legacy_kind TEXT NOT NULL, legacy_id TEXT NOT NULL,
    provider_id TEXT, canonical_id TEXT NOT NULL REFERENCES canonical_contents(id),
    available INTEGER NOT NULL DEFAULT 1, priority INTEGER NOT NULL DEFAULT 0,
    raw_json TEXT NOT NULL, normalized_json TEXT NOT NULL, decision_json TEXT NOT NULL, fingerprint TEXT NOT NULL,
    UNIQUE(playlist_id, origin_kind, origin_id)
  );
  CREATE INDEX IF NOT EXISTS aggregation_by_canonical ON aggregation_sources(canonical_id, available, priority);
  CREATE INDEX IF NOT EXISTS aggregation_by_legacy ON aggregation_sources(legacy_kind, legacy_id);
  CREATE TABLE IF NOT EXISTS aggregation_payloads (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, legacy_id TEXT NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY(playlist_id, kind, legacy_id)
  );
  CREATE TABLE IF NOT EXISTS canonical_external_ids (
    namespace TEXT NOT NULL, external_id TEXT NOT NULL, kind TEXT NOT NULL,
    canonical_id TEXT NOT NULL REFERENCES canonical_contents(id), verified INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(namespace, external_id, kind, canonical_id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS canonical_verified_external ON canonical_external_ids(namespace, external_id, kind) WHERE verified=1;
  CREATE TABLE IF NOT EXISTS canonical_categories (id TEXT PRIMARY KEY, label_fr TEXT NOT NULL, label_en TEXT NOT NULL, axis TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, merged_into TEXT);
  CREATE TABLE IF NOT EXISTS canonical_assignments (canonical_id TEXT NOT NULL REFERENCES canonical_contents(id), category_id TEXT NOT NULL REFERENCES canonical_categories(id), origin TEXT NOT NULL, confidence INTEGER NOT NULL, PRIMARY KEY(canonical_id, category_id, origin));
  CREATE INDEX IF NOT EXISTS canonical_category_contents ON canonical_assignments(category_id, canonical_id);
  CREATE TABLE IF NOT EXISTS canonical_overrides (canonical_id TEXT PRIMARY KEY REFERENCES canonical_contents(id), value_json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS canonical_aliases (old_id TEXT PRIMARY KEY,canonical_id TEXT NOT NULL REFERENCES canonical_contents(id));
  CREATE TABLE IF NOT EXISTS canonical_user_state (canonical_id TEXT PRIMARY KEY REFERENCES canonical_contents(id), is_favorite INTEGER NOT NULL DEFAULT 0, position REAL, duration REAL, progress_updated_at TEXT);
  CREATE TABLE IF NOT EXISTS aggregation_jobs (id INTEGER PRIMARY KEY CHECK(id=1), revision TEXT NOT NULL DEFAULT '', cursor TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', has_index INTEGER NOT NULL DEFAULT 0);
  INSERT OR IGNORE INTO aggregation_jobs(id) VALUES(1);
  CREATE TABLE IF NOT EXISTS metadata_cache (cache_key TEXT PRIMARY KEY, payload TEXT NOT NULL, expires_at INTEGER NOT NULL, negative INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS aggregation_materialized (kind TEXT NOT NULL, legacy_id TEXT NOT NULL, source_id TEXT NOT NULL, PRIMARY KEY(kind,legacy_id));
  CREATE TABLE IF NOT EXISTS aggregation_clock (id INTEGER PRIMARY KEY CHECK(id=1), value INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS aggregation_presentation_clock (id INTEGER PRIMARY KEY CHECK(id=1), value INTEGER NOT NULL DEFAULT 0);
  INSERT OR IGNORE INTO aggregation_presentation_clock(id) VALUES(1);
  INSERT OR IGNORE INTO aggregation_clock(id) VALUES(1);
  CREATE TRIGGER IF NOT EXISTS aggregation_payload_insert AFTER INSERT ON aggregation_payloads BEGIN UPDATE aggregation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_payload_update AFTER UPDATE ON aggregation_payloads WHEN OLD.payload IS NOT NEW.payload BEGIN UPDATE aggregation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_movie_delete BEFORE DELETE ON movies BEGIN
    INSERT INTO canonical_user_state(canonical_id,is_favorite,position,duration,progress_updated_at)
      SELECT s.canonical_id, OLD.is_favorite, wp.position_seconds, wp.duration_seconds, wp.updated_at
      FROM aggregation_sources s LEFT JOIN watch_progress wp ON wp.media_id=OLD.id AND wp.media_kind='movie'
      WHERE s.legacy_kind='movie' AND s.legacy_id=OLD.id
      ON CONFLICT(canonical_id) DO UPDATE SET is_favorite=MAX(canonical_user_state.is_favorite,excluded.is_favorite),
        position=CASE WHEN excluded.progress_updated_at>COALESCE(canonical_user_state.progress_updated_at,'') THEN excluded.position ELSE canonical_user_state.position END,
        duration=CASE WHEN excluded.progress_updated_at>COALESCE(canonical_user_state.progress_updated_at,'') THEN excluded.duration ELSE canonical_user_state.duration END,
        progress_updated_at=MAX(COALESCE(canonical_user_state.progress_updated_at,''),COALESCE(excluded.progress_updated_at,''));
    UPDATE aggregation_sources SET available=0 WHERE legacy_kind='movie' AND legacy_id=OLD.id;
  END;
  CREATE TRIGGER IF NOT EXISTS aggregation_episode_delete BEFORE DELETE ON episodes BEGIN
    INSERT INTO canonical_user_state(canonical_id,position,duration,progress_updated_at)
      SELECT s.canonical_id,wp.position_seconds,wp.duration_seconds,wp.updated_at FROM aggregation_sources s JOIN watch_progress wp ON wp.media_id=OLD.id AND wp.media_kind='episode'
      WHERE s.legacy_kind='episode' AND s.legacy_id=OLD.id
      ON CONFLICT(canonical_id) DO UPDATE SET position=CASE WHEN excluded.progress_updated_at>COALESCE(canonical_user_state.progress_updated_at,'') THEN excluded.position ELSE canonical_user_state.position END,
        duration=CASE WHEN excluded.progress_updated_at>COALESCE(canonical_user_state.progress_updated_at,'') THEN excluded.duration ELSE canonical_user_state.duration END,
        progress_updated_at=MAX(COALESCE(canonical_user_state.progress_updated_at,''),COALESCE(excluded.progress_updated_at,''));
    UPDATE aggregation_sources SET available=0 WHERE legacy_kind='episode' AND legacy_id=OLD.id;
  END;
  CREATE TRIGGER IF NOT EXISTS aggregation_series_delete BEFORE DELETE ON series BEGIN UPDATE aggregation_sources SET available=0 WHERE legacy_kind='series' AND legacy_id=OLD.id; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_channel_delete BEFORE DELETE ON channels BEGIN UPDATE aggregation_sources SET available=0 WHERE origin_kind='channel' AND origin_id=OLD.id; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_episode_insert AFTER INSERT ON episodes BEGIN UPDATE aggregation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_episode_update AFTER UPDATE ON episodes WHEN OLD.name IS NOT NEW.name OR OLD.season_number IS NOT NEW.season_number OR OLD.episode_number IS NOT NEW.episode_number OR OLD.stream_url IS NOT NEW.stream_url BEGIN UPDATE aggregation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_episode_remove AFTER DELETE ON episodes BEGIN UPDATE aggregation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_channel_url AFTER UPDATE ON channels WHEN OLD.stream_url IS NOT NEW.stream_url BEGIN UPDATE aggregation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_movie_url AFTER UPDATE ON movies WHEN OLD.stream_url IS NOT NEW.stream_url OR OLD.external_id IS NOT NEW.external_id BEGIN UPDATE aggregation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_series_provider AFTER UPDATE ON series WHEN OLD.external_id IS NOT NEW.external_id BEGIN UPDATE aggregation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS canonical_changed AFTER INSERT ON canonical_contents BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS canonical_updated AFTER UPDATE ON canonical_contents WHEN OLD.metadata_json IS NOT NEW.metadata_json OR OLD.status IS NOT NEW.status BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS canonical_source_added AFTER INSERT ON aggregation_sources BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS canonical_source_updated AFTER UPDATE ON aggregation_sources WHEN OLD.canonical_id IS NOT NEW.canonical_id OR OLD.available IS NOT NEW.available OR OLD.priority IS NOT NEW.priority BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS canonical_category_updated AFTER UPDATE ON canonical_categories BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS canonical_category_added AFTER INSERT ON canonical_categories BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS canonical_assignment_added AFTER INSERT ON canonical_assignments BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS canonical_assignment_removed AFTER DELETE ON canonical_assignments BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS canonical_source_removed AFTER DELETE ON aggregation_sources BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS canonical_favorite_updated AFTER UPDATE ON canonical_user_state WHEN OLD.is_favorite IS NOT NEW.is_favorite BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_manual_added AFTER INSERT ON canonical_overrides BEGIN UPDATE aggregation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_manual_updated AFTER UPDATE ON canonical_overrides BEGIN UPDATE aggregation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_manual_removed AFTER DELETE ON canonical_overrides BEGIN UPDATE aggregation_clock SET value=value+1; END;
  CREATE TRIGGER IF NOT EXISTS aggregation_identity_reassigned AFTER UPDATE ON aggregation_sources WHEN OLD.canonical_id IS NOT NEW.canonical_id BEGIN UPDATE aggregation_clock SET value=value+1; END;
`;

// Live metadata has its own clock: a VOD refresh or an unchanged source check
// must not force tens of thousands of channels through the JS index again.
export const migrationV14 = `
  CREATE TABLE IF NOT EXISTS vod_catalog_revision (id INTEGER PRIMARY KEY CHECK(id = 1), value INTEGER NOT NULL);
  INSERT OR IGNORE INTO vod_catalog_revision(id, value) VALUES (1, 0);
  CREATE TRIGGER IF NOT EXISTS vod_movie_insert AFTER INSERT ON movies BEGIN UPDATE vod_catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS vod_movie_delete AFTER DELETE ON movies BEGIN UPDATE vod_catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS vod_series_insert AFTER INSERT ON series BEGIN UPDATE vod_catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS vod_series_delete AFTER DELETE ON series BEGIN UPDATE vod_catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS vod_movie_metadata AFTER UPDATE ON movies
  WHEN OLD.name IS NOT NEW.name OR OLD.display_name IS NOT NEW.display_name OR OLD.sort_name IS NOT NEW.sort_name
    OR OLD.category_id IS NOT NEW.category_id OR OLD.playlist_id IS NOT NEW.playlist_id OR OLD.genre IS NOT NEW.genre
    OR OLD.release_year IS NOT NEW.release_year OR OLD.added_at IS NOT NEW.added_at OR OLD.poster_url IS NOT NEW.poster_url
    OR OLD.backdrop_url IS NOT NEW.backdrop_url OR OLD.plot IS NOT NEW.plot OR OLD.rating IS NOT NEW.rating
  BEGIN UPDATE vod_catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS vod_series_metadata AFTER UPDATE ON series
  WHEN OLD.name IS NOT NEW.name OR OLD.display_name IS NOT NEW.display_name OR OLD.sort_name IS NOT NEW.sort_name
    OR OLD.category_id IS NOT NEW.category_id OR OLD.playlist_id IS NOT NEW.playlist_id OR OLD.genre IS NOT NEW.genre
    OR OLD.release_year IS NOT NEW.release_year OR OLD.added_at IS NOT NEW.added_at OR OLD.poster_url IS NOT NEW.poster_url
    OR OLD.backdrop_url IS NOT NEW.backdrop_url OR OLD.plot IS NOT NEW.plot OR OLD.rating IS NOT NEW.rating
  BEGIN UPDATE vod_catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS vod_category_metadata AFTER UPDATE ON categories
  WHEN (OLD.name IS NOT NEW.name OR OLD.display_name IS NOT NEW.display_name OR OLD.sort_name IS NOT NEW.sort_name OR OLD.kind IS NOT NEW.kind)
    AND (EXISTS(SELECT 1 FROM movies WHERE category_id = NEW.id) OR EXISTS(SELECT 1 FROM series WHERE category_id = NEW.id))
  BEGIN UPDATE vod_catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TABLE IF NOT EXISTS live_catalog_revision (id INTEGER PRIMARY KEY CHECK(id = 1), value INTEGER NOT NULL);
  INSERT OR IGNORE INTO live_catalog_revision(id, value) VALUES (1, 0);
  CREATE TRIGGER IF NOT EXISTS live_index_insert AFTER INSERT ON channels BEGIN UPDATE live_catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS live_index_delete AFTER DELETE ON channels BEGIN UPDATE live_catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS live_index_metadata AFTER UPDATE OF name, playlist_id, category_id, tvg_id, tvg_name, logo_url, language, country ON channels
  WHEN OLD.name IS NOT NEW.name OR OLD.playlist_id IS NOT NEW.playlist_id OR OLD.category_id IS NOT NEW.category_id
    OR OLD.tvg_id IS NOT NEW.tvg_id OR OLD.tvg_name IS NOT NEW.tvg_name OR OLD.logo_url IS NOT NEW.logo_url
    OR OLD.language IS NOT NEW.language OR OLD.country IS NOT NEW.country
  BEGIN UPDATE live_catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS live_index_category AFTER UPDATE OF name ON categories
  WHEN OLD.name IS NOT NEW.name AND EXISTS(SELECT 1 FROM channels WHERE category_id = NEW.id)
  BEGIN UPDATE live_catalog_revision SET value = value + 1 WHERE id = 1; END;
`;

// Derived data only: never store playback URLs or authentication here.
export const migrationV13 = `
  CREATE TABLE IF NOT EXISTS catalog_revision (id INTEGER PRIMARY KEY CHECK(id = 1), value INTEGER NOT NULL);
  INSERT OR IGNORE INTO catalog_revision(id, value) VALUES (1, 0);
  CREATE TABLE IF NOT EXISTS catalog_snapshots (cache_key TEXT PRIMARY KEY, revision TEXT NOT NULL, payload TEXT NOT NULL);
  CREATE TRIGGER IF NOT EXISTS live_insert AFTER INSERT ON channels BEGIN UPDATE catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS live_delete AFTER DELETE ON channels BEGIN UPDATE catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS live_metadata AFTER UPDATE OF name, playlist_id, category_id, tvg_id, tvg_name, logo_url, language, country ON channels
  BEGIN UPDATE catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS live_category AFTER UPDATE OF name ON categories BEGIN UPDATE catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS movie_insert AFTER INSERT ON movies BEGIN UPDATE catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS movie_delete AFTER DELETE ON movies BEGIN UPDATE catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS movie_metadata AFTER UPDATE OF name, category_id, genre, release_year, added_at, poster_url, backdrop_url, plot, rating ON movies BEGIN UPDATE catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS series_insert AFTER INSERT ON series BEGIN UPDATE catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS series_delete AFTER DELETE ON series BEGIN UPDATE catalog_revision SET value = value + 1 WHERE id = 1; END;
  CREATE TRIGGER IF NOT EXISTS series_metadata AFTER UPDATE OF name, category_id, genre, release_year, added_at, poster_url, backdrop_url, plot, rating ON series BEGIN UPDATE catalog_revision SET value = value + 1 WHERE id = 1; END;
`;

export const migrationV1 = `
  CREATE TABLE IF NOT EXISTS playlists (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    source_kind TEXT NOT NULL,
    endpoint TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_synced_at TEXT,
    channel_count INTEGER NOT NULL DEFAULT 0,
    sync_status TEXT NOT NULL DEFAULT 'idle',
    last_error TEXT
  );

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY NOT NULL,
    playlist_id TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY NOT NULL,
    playlist_id TEXT NOT NULL,
    category_id TEXT,
    name TEXT NOT NULL,
    stream_url TEXT NOT NULL,
    tvg_id TEXT,
    tvg_name TEXT,
    logo_url TEXT,
    language TEXT,
    country TEXT,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    last_watched_at TEXT,
    FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS movies (
    id TEXT PRIMARY KEY NOT NULL,
    playlist_id TEXT NOT NULL,
    category_id TEXT,
    name TEXT NOT NULL,
    stream_url TEXT NOT NULL,
    poster_url TEXT,
    plot TEXT,
    release_year INTEGER,
    FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS series (
    id TEXT PRIMARY KEY NOT NULL,
    playlist_id TEXT NOT NULL,
    category_id TEXT,
    name TEXT NOT NULL,
    poster_url TEXT,
    plot TEXT,
    FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS episodes (
    id TEXT PRIMARY KEY NOT NULL,
    series_id TEXT NOT NULL,
    season_number INTEGER NOT NULL,
    episode_number INTEGER NOT NULL,
    name TEXT NOT NULL,
    stream_url TEXT NOT NULL,
    duration_seconds INTEGER,
    FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS watch_progress (
    media_id TEXT NOT NULL,
    media_kind TEXT NOT NULL,
    position_seconds REAL NOT NULL,
    duration_seconds REAL NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (media_id, media_kind)
  );

  CREATE TABLE IF NOT EXISTS epg_programmes (
    id TEXT PRIMARY KEY NOT NULL,
    playlist_id TEXT NOT NULL,
    channel_tvg_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_categories_playlist
    ON categories(playlist_id, kind, position);
  CREATE INDEX IF NOT EXISTS idx_channels_playlist
    ON channels(playlist_id, category_id, name COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_channels_tvg
    ON channels(playlist_id, tvg_id);
  CREATE INDEX IF NOT EXISTS idx_movies_playlist
    ON movies(playlist_id, category_id, name COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_series_playlist
    ON series(playlist_id, category_id, name COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_episodes_series
    ON episodes(series_id, season_number, episode_number);
  CREATE INDEX IF NOT EXISTS idx_epg_now_next
    ON epg_programmes(playlist_id, channel_tvg_id, starts_at, ends_at);
`;

export const migrationV2 = `
  ALTER TABLE playlists ADD COLUMN source_fingerprint TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_playlists_source_fingerprint
    ON playlists(source_fingerprint)
    WHERE source_fingerprint IS NOT NULL;
`;

export const migrationV3 = `
  ALTER TABLE playlists ADD COLUMN http_etag TEXT;
  ALTER TABLE playlists ADD COLUMN http_last_modified TEXT;
`;

export const migrationV4 = `
  CREATE TABLE IF NOT EXISTS epg_sources (
    playlist_id TEXT PRIMARY KEY NOT NULL,
    endpoint TEXT NOT NULL,
    http_etag TEXT,
    http_last_modified TEXT,
    last_synced_at TEXT,
    expires_at TEXT,
    last_error TEXT,
    FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE
  );
`;

export const migrationV5 = `
  ALTER TABLE movies ADD COLUMN external_id TEXT;
  ALTER TABLE movies ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE series ADD COLUMN external_id TEXT;
  ALTER TABLE series ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0;
`;

export const migrationV6 = `
  ALTER TABLE categories ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE categories ADD COLUMN sort_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE channels ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE channels ADD COLUMN sort_name TEXT NOT NULL DEFAULT '';
  CREATE INDEX IF NOT EXISTS idx_categories_display_sort
    ON categories(playlist_id, kind, sort_name COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_channels_display_sort
    ON channels(playlist_id, category_id, sort_name COLLATE NOCASE);
`;

export const migrationV7 = `
  CREATE INDEX IF NOT EXISTS idx_channels_playlist_sort
    ON channels(playlist_id, sort_name COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_channels_playlist_recent
    ON channels(playlist_id, last_watched_at DESC);
  CREATE INDEX IF NOT EXISTS idx_movies_name
    ON movies(name COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_movies_release
    ON movies(release_year DESC);
  CREATE INDEX IF NOT EXISTS idx_movies_category
    ON movies(category_id);
  CREATE INDEX IF NOT EXISTS idx_series_name
    ON series(name COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_series_category
    ON series(category_id);
`;

export const migrationV8 = `
  ALTER TABLE movies ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE movies ADD COLUMN sort_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE series ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE series ADD COLUMN sort_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE episodes ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE episodes ADD COLUMN sort_name TEXT NOT NULL DEFAULT '';
  CREATE INDEX IF NOT EXISTS idx_movies_display_sort
    ON movies(sort_name COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_series_display_sort
    ON series(sort_name COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_episodes_display_sort
    ON episodes(series_id, season_number, episode_number, sort_name COLLATE NOCASE);
`;

export const migrationV9 = `
  CREATE INDEX IF NOT EXISTS idx_movies_category_sort
    ON movies(category_id, sort_name COLLATE NOCASE, id);
  CREATE INDEX IF NOT EXISTS idx_series_category_sort
    ON series(category_id, sort_name COLLATE NOCASE, id);
  CREATE INDEX IF NOT EXISTS idx_movies_favorite_sort
    ON movies(is_favorite, sort_name COLLATE NOCASE, id);
  CREATE INDEX IF NOT EXISTS idx_series_favorite_sort
    ON series(is_favorite, sort_name COLLATE NOCASE, id);
`;

export const migrationV10 = `
  CREATE INDEX IF NOT EXISTS idx_channels_locale_sort
    ON channels(playlist_id, country, language, sort_name COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_categories_kind_sort
    ON categories(playlist_id, kind, sort_name COLLATE NOCASE, id);
`;

export const migrationV11 = `
  CREATE INDEX IF NOT EXISTS idx_channels_faceted_browse
    ON channels(playlist_id, language, country, category_id, sort_name COLLATE NOCASE);
`;

export const migrationV12 = `
  ALTER TABLE movies ADD COLUMN genre TEXT;
  ALTER TABLE movies ADD COLUMN rating REAL;
  ALTER TABLE movies ADD COLUMN backdrop_url TEXT;
  ALTER TABLE movies ADD COLUMN added_at TEXT;
  ALTER TABLE series ADD COLUMN genre TEXT;
  ALTER TABLE series ADD COLUMN rating REAL;
  ALTER TABLE series ADD COLUMN backdrop_url TEXT;
  ALTER TABLE series ADD COLUMN release_year INTEGER;
  ALTER TABLE series ADD COLUMN added_at TEXT;
  CREATE INDEX IF NOT EXISTS idx_movies_added
    ON movies(added_at DESC, id);
  CREATE INDEX IF NOT EXISTS idx_series_added
    ON series(added_at DESC, id);
  CREATE INDEX IF NOT EXISTS idx_series_release
    ON series(release_year DESC, id);
`;

// V20: Home rows (watched and favorite channels) read through small partial indexes instead of
// the whole channel table; the newest titles of a catalog are read in index order; catalog counts
// and category totals read (kind, adult) from an index instead of every wide content row.
export const migrationV20 = `
  CREATE INDEX IF NOT EXISTS channels_watched ON channels(last_watched_at) WHERE last_watched_at IS NOT NULL;
  CREATE INDEX IF NOT EXISTS channels_favorite ON channels(is_favorite) WHERE is_favorite = 1;
  CREATE INDEX IF NOT EXISTS canonical_kind_recent ON canonical_contents(kind, adult, release_year DESC, updated_at DESC, search_key, id);
  CREATE INDEX IF NOT EXISTS canonical_kind_adult ON canonical_contents(kind, adult, search_key, id);
`;

// V21: word index of the aggregated catalog (search reads words instead of every source's JSON).
// A catalog that already exists is indexed in the background; searches use the former scan until then.
export const migrationV21 = `
  CREATE TABLE IF NOT EXISTS search_terms (term TEXT NOT NULL, canonical_id TEXT NOT NULL, PRIMARY KEY(term, canonical_id)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS search_terms_canonical ON search_terms(canonical_id);
  CREATE TABLE IF NOT EXISTS search_index_state (id INTEGER PRIMARY KEY CHECK(id=1), ready INTEGER NOT NULL DEFAULT 0, cursor TEXT NOT NULL DEFAULT '');
  INSERT OR IGNORE INTO search_index_state(id, ready) SELECT 1, NOT EXISTS(SELECT 1 FROM canonical_contents);
`;

// V22: words of guide programme titles (programme search read every programme title before).
export const migrationV22 = `
  CREATE TABLE IF NOT EXISTS epg_title_terms (term TEXT NOT NULL, title TEXT NOT NULL, PRIMARY KEY(term, title)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS epg_programmes_title ON epg_programmes(title, starts_at);
  ALTER TABLE search_index_state ADD COLUMN programmes_ready INTEGER NOT NULL DEFAULT 0;
  UPDATE search_index_state SET programmes_ready = NOT EXISTS(SELECT 1 FROM epg_programmes);
`;

// V23: each word carries its identity's title key, so the first matches in title order are read
// from the word index alone (short words match tens of thousands of identities). The current words
// of each identity are kept in one row (diffs without a second index). Words are rebuilt in the
// background; searches use the former scan until then.
export const migrationV23 = `
  DROP TABLE IF EXISTS search_terms;
  CREATE TABLE search_terms (term TEXT NOT NULL, search_key TEXT NOT NULL, canonical_id TEXT NOT NULL, PRIMARY KEY(term, search_key, canonical_id)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS search_documents (canonical_id TEXT PRIMARY KEY, search_key TEXT NOT NULL, terms TEXT NOT NULL) WITHOUT ROWID;
  UPDATE search_index_state SET ready = NOT EXISTS(SELECT 1 FROM canonical_contents), cursor = '';
`;

// V24: identities also carry the language, country and quality of their sources as index words, so
// `football arabe` reads candidates from the index: catalogs indexed before are indexed again.
export const migrationV24 = `
  UPDATE search_index_state SET ready = NOT EXISTS(SELECT 1 FROM canonical_contents), cursor = '';
`;

// V25: identities also carry their categories as index words (`~category:sports`), so a theme search
// reads its first matches in title order: catalogs indexed before are indexed again.
export const migrationV25 = `
  UPDATE search_index_state SET ready = NOT EXISTS(SELECT 1 FROM canonical_contents), cursor = '';
`;

// V26: exclusive transactions ran on connections without foreign keys, so deleting a source left its
// channels, titles and catalog sources behind (shown in Films and Series). The orphan rows are removed
// in code (\`purgeOrphanRows\`) after this statement; derived snapshots counted them.
// Deleting a channel looked up its catalog sources without an index (a full scan per channel: a large
// source took minutes to delete once cascades ran). A channel's catalog sources share its playlist.
export const migrationV26 = `
  DROP TRIGGER IF EXISTS aggregation_channel_delete;
  CREATE TRIGGER aggregation_channel_delete BEFORE DELETE ON channels BEGIN
    UPDATE aggregation_sources SET available=0 WHERE playlist_id=OLD.playlist_id AND origin_kind='channel' AND origin_id=OLD.id;
  END;
  DELETE FROM catalog_snapshots;
`;

// V27: catalog identities left by removed sources are deleted in the background (\`deleteOrphanIdentities\`):
// earlier removals left them, and every new title was compared with them.
export const migrationV27 = `
  CREATE TABLE IF NOT EXISTS pending_cleanups (task TEXT PRIMARY KEY);
  INSERT OR IGNORE INTO pending_cleanups(task) VALUES ('orphan-identities');
`;

// Each guide refresh marks the programmes it wrote, then deletes the ones it no longer lists.
export const migrationV28 = `
  ALTER TABLE epg_programmes ADD COLUMN sync_stamp INTEGER;
`;
// V29: the live catalog's own clock. The presentation clock moves for every title (opening a movie's
// details reclassifies it), and the live snapshot keyed on it was thrown away each time: the next
// guide or live screen rebuilt every channel (47 s for 45,000 channels on a TV). This one moves only
// when what the live catalog reads changes: the identities, genres and categories of channels.
const BULK_OFF = '(SELECT active FROM aggregation_bulk WHERE id=1)=0';
const CHANNEL_OF = (id: string) => `EXISTS(SELECT 1 FROM aggregation_sources WHERE canonical_id=${id} AND origin_kind='channel')`;
const BUMP_LIVE = 'BEGIN UPDATE live_presentation_clock SET value=value+1 WHERE id=1; END;';
export const migrationV29 = `
  CREATE TABLE IF NOT EXISTS live_presentation_clock (id INTEGER PRIMARY KEY CHECK(id=1), value INTEGER NOT NULL DEFAULT 0);
  INSERT OR IGNORE INTO live_presentation_clock(id) VALUES(1);
  CREATE TRIGGER IF NOT EXISTS live_source_added AFTER INSERT ON aggregation_sources WHEN NEW.origin_kind='channel' AND ${BULK_OFF} ${BUMP_LIVE}
  CREATE TRIGGER IF NOT EXISTS live_source_updated AFTER UPDATE ON aggregation_sources WHEN (NEW.origin_kind='channel' OR OLD.origin_kind='channel') AND (OLD.canonical_id IS NOT NEW.canonical_id OR OLD.available IS NOT NEW.available OR OLD.priority IS NOT NEW.priority) AND ${BULK_OFF} ${BUMP_LIVE}
  CREATE TRIGGER IF NOT EXISTS live_source_removed AFTER DELETE ON aggregation_sources WHEN OLD.origin_kind='channel' ${BUMP_LIVE}
  CREATE TRIGGER IF NOT EXISTS live_canonical_updated AFTER UPDATE ON canonical_contents WHEN (OLD.metadata_json IS NOT NEW.metadata_json OR OLD.status IS NOT NEW.status OR OLD.kind IS NOT NEW.kind OR OLD.adult IS NOT NEW.adult) AND ${BULK_OFF} AND ${CHANNEL_OF('NEW.id')} ${BUMP_LIVE}
  CREATE TRIGGER IF NOT EXISTS live_assignment_added AFTER INSERT ON canonical_assignments WHEN ${BULK_OFF} AND ${CHANNEL_OF('NEW.canonical_id')} ${BUMP_LIVE}
  CREATE TRIGGER IF NOT EXISTS live_assignment_removed AFTER DELETE ON canonical_assignments WHEN ${BULK_OFF} AND ${CHANNEL_OF('OLD.canonical_id')} ${BUMP_LIVE}
  CREATE TRIGGER IF NOT EXISTS live_category_added AFTER INSERT ON canonical_categories ${BUMP_LIVE}
  CREATE TRIGGER IF NOT EXISTS live_category_updated AFTER UPDATE ON canonical_categories ${BUMP_LIVE}
`;

// The live catalog reads, for each channel, the identity the aggregation gave it. Through the unique
// (playlist, kind, origin) index each lookup read a whole aggregation row, raw and normalized JSON
// included: 18 s of the 50 s needed to rebuild 45,000 channels on a TV. This index answers alone.
// Building it reads every aggregation row (about 90 s with 200,000 titles on a TV): it is built in
// the background after startup (`buildChannelIdentityIndex`), never in a migration that holds the
// start screen. V30 created it during development builds only.
export const CHANNEL_IDENTITY_INDEX = "CREATE INDEX IF NOT EXISTS aggregation_channel_identity ON aggregation_sources(origin_id, playlist_id, canonical_id) WHERE origin_kind='channel'";
export const migrationV30 = 'SELECT 1;';

// Development builds created this index at startup; aggregation reads the existing canonical index instead.
export const migrationV31 = 'DROP INDEX IF EXISTS aggregation_unavailable;';

// V32: movie details read from the provider (genre, plot, cast...) are written in groups while
// `vod_enrichment.active` is set: the catalog revision then stays put. Each details write used to move
// it, and the next aggregation pass read every title again (200,000 rows) for one changed movie. The
// genre is applied to the movie's identity at once; the next pass a synchronization starts reads the
// stored row like any other.
// V32: movie details read from the provider in the background (`get_vod_info`). While they are
// written (`vod_enrichment.active`, set inside the write transaction only) the revisions stay as they
// are: one movie used to start a whole aggregation pass. The app moves them on later, once for many.
// `list_signature` is what the provider's movie list said last, so a sync no longer takes details
// read since then for a change and erases them. The index of movies still to read is built in the
// background (`movieDetails.pending`): built here it held the first start after the update for 10 s.
export const migrationV32 = `
  CREATE TABLE IF NOT EXISTS vod_enrichment (id INTEGER PRIMARY KEY CHECK(id = 1), active INTEGER NOT NULL DEFAULT 0);
  INSERT OR IGNORE INTO vod_enrichment(id, active) VALUES (1, 0);
  DROP TRIGGER IF EXISTS movie_metadata;
  CREATE TRIGGER movie_metadata AFTER UPDATE OF name, category_id, genre, release_year, added_at, poster_url, backdrop_url, plot, rating ON movies
  WHEN (SELECT active FROM vod_enrichment WHERE id = 1) = 0
  BEGIN UPDATE catalog_revision SET value = value + 1 WHERE id = 1; END;
  DROP TRIGGER IF EXISTS vod_movie_metadata;
  CREATE TRIGGER vod_movie_metadata AFTER UPDATE ON movies
  WHEN (OLD.name IS NOT NEW.name OR OLD.display_name IS NOT NEW.display_name OR OLD.sort_name IS NOT NEW.sort_name
    OR OLD.category_id IS NOT NEW.category_id OR OLD.playlist_id IS NOT NEW.playlist_id OR OLD.genre IS NOT NEW.genre
    OR OLD.release_year IS NOT NEW.release_year OR OLD.added_at IS NOT NEW.added_at OR OLD.poster_url IS NOT NEW.poster_url
    OR OLD.backdrop_url IS NOT NEW.backdrop_url OR OLD.plot IS NOT NEW.plot OR OLD.rating IS NOT NEW.rating)
    AND (SELECT active FROM vod_enrichment WHERE id = 1) = 0
  BEGIN UPDATE vod_catalog_revision SET value = value + 1 WHERE id = 1; END;
  ALTER TABLE movies ADD COLUMN cast_names TEXT;
  ALTER TABLE movies ADD COLUMN director TEXT;
  ALTER TABLE movies ADD COLUMN duration_seconds INTEGER;
  ALTER TABLE movies ADD COLUMN list_signature TEXT;
`;

// V33: episodes a sync brought after the last one known of a series (`seriesNews`). The series that
// is followed shows them in Continue watching as a new episode for three weeks.
export const migrationV33 = `
  CREATE TABLE IF NOT EXISTS series_news (
    series_id TEXT PRIMARY KEY NOT NULL,
    season INTEGER NOT NULL,
    episode INTEGER NOT NULL,
    count INTEGER NOT NULL,
    found_at TEXT NOT NULL,
    FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE CASCADE
  );
`;

// V34: movie details saved and not yet shown in the rows are counted here, in the same transaction
// as the details. Counted in memory, they stayed out of the rows when the app closed before the next
// publish, until other details came (the next day, once the daily reading was spent).
export const migrationV34 = `
  ALTER TABLE vod_enrichment ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
`;

// V35: the provider's own channel order (Xtream `num`, the line of an M3U entry). Zapping and channel
// numbers follow it instead of the alphabet. Channels already imported take it from the provider's
// saved entry, without a new synchronization; the trigger is set after, not to fire once per row.
export const migrationV35 = `
  ALTER TABLE channels ADD COLUMN provider_order INTEGER;
  UPDATE channels SET provider_order = (
    SELECT NULLIF(CAST(json_extract(raw.payload, '$.num') AS INTEGER), 0) FROM aggregation_payloads raw
    WHERE raw.playlist_id = channels.playlist_id AND raw.kind = 'channel' AND raw.legacy_id = channels.id
  );
  CREATE TRIGGER IF NOT EXISTS live_index_order AFTER UPDATE OF provider_order ON channels
  WHEN OLD.provider_order IS NOT NEW.provider_order
  BEGIN UPDATE live_catalog_revision SET value = value + 1 WHERE id = 1; END;
  UPDATE live_catalog_revision SET value = value + 1 WHERE id = 1;
`;

// V36: a pass that brings most of a catalog leaves the word index to one rebuild at its end, while
// searches keep reading the former one: the rebuild still owed survives a restart.
export const migrationV36 = `
  ALTER TABLE search_index_state ADD COLUMN rebuild INTEGER NOT NULL DEFAULT 0;
`;

// V37: a lighter catalog. A source row keeps the fields the screens read (name, url, country,
// quality, genres) in columns and the hash of its normalization input (raw_hash) instead of the raw
// and normalized JSON: 1.5 kB less a source, a third of the writes of a classification. Rows are
// filled by the next pass (the rules version moved), not here: rewriting every row would hold the
// start screen. Genre assignments become a table without rowid, ordered by its key: one tree to write
// instead of two. The table is small (one row per title and genre), so it is copied here.
export const migrationV37 = `
  ALTER TABLE aggregation_sources ADD COLUMN raw_hash INTEGER;
  ALTER TABLE aggregation_sources ADD COLUMN name TEXT;
  ALTER TABLE aggregation_sources ADD COLUMN url TEXT;
  ALTER TABLE aggregation_sources ADD COLUMN country TEXT;
  ALTER TABLE aggregation_sources ADD COLUMN quality TEXT;
  ALTER TABLE aggregation_sources ADD COLUMN genres TEXT;
  CREATE TABLE canonical_assignments_v37 (canonical_id TEXT NOT NULL REFERENCES canonical_contents(id), category_id TEXT NOT NULL REFERENCES canonical_categories(id), origin TEXT NOT NULL, confidence INTEGER NOT NULL, PRIMARY KEY(canonical_id, category_id, origin)) WITHOUT ROWID;
  INSERT INTO canonical_assignments_v37 SELECT canonical_id, category_id, origin, confidence FROM canonical_assignments ORDER BY canonical_id, category_id, origin;
  DROP TABLE canonical_assignments;
  ALTER TABLE canonical_assignments_v37 RENAME TO canonical_assignments;
  CREATE INDEX IF NOT EXISTS canonical_category_contents ON canonical_assignments(category_id, canonical_id);
  CREATE TRIGGER canonical_assignment_added AFTER INSERT ON canonical_assignments WHEN ${BULK_OFF} BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER canonical_assignment_removed AFTER DELETE ON canonical_assignments WHEN ${BULK_OFF} BEGIN UPDATE aggregation_presentation_clock SET value=value+1; END;
  CREATE TRIGGER live_assignment_added AFTER INSERT ON canonical_assignments WHEN ${BULK_OFF} AND ${CHANNEL_OF('NEW.canonical_id')} ${BUMP_LIVE}
  CREATE TRIGGER live_assignment_removed AFTER DELETE ON canonical_assignments WHEN ${BULK_OFF} AND ${CHANNEL_OF('OLD.canonical_id')} ${BUMP_LIVE}
`;

// V38: a lighter database (step 2 of the 2027 roadmap, `docs/RUST_CORE.md`).
// - A search word keeps the number of its document (`search_documents.doc`) instead of the identity's id and title
//   key: 110 bytes a word before, for 1.2 million words on a real catalog. The former tables are renamed and dropped
//   by the rebuild that follows (`buildSearchIndex`); searches read the former scan until then.
// - Provider records and identities written before still hold fields nothing reads (`PROVIDER_PAYLOAD_FIELDS`,
//   `UNSTORED_EVIDENCE`): they are trimmed in the background (`compactStoredRecords`), not here, since rewriting
//   200,000 rows would hold the start screen. While it writes, `storage_compaction.active` keeps the payload trigger
//   from starting a classification pass: what classification reads does not change.
// - The sections a first import committed (`import_checkpoints`): an import killed after Live goes on from there.
// - Indexes a longer one starts with are dropped ((category_id) is the start of (category_id, sort_name, id)); the
//   favorite indexes, one entry per title, become partial ones built in the background (`catalogIndexes.ts`).
/** V38's word index: a number per identity, and each word kept once per number (tests build it alone). */
export const searchTablesV38 = `
  DROP TABLE IF EXISTS search_terms_staged; DROP TABLE IF EXISTS search_documents_staged;
  DROP TABLE IF EXISTS search_terms_next; DROP TABLE IF EXISTS search_documents_next;
  DROP TABLE IF EXISTS search_terms_old; DROP TABLE IF EXISTS search_documents_old;
  ALTER TABLE search_terms RENAME TO search_terms_old;
  ALTER TABLE search_documents RENAME TO search_documents_old;
  CREATE TABLE search_documents (doc INTEGER PRIMARY KEY, canonical_id TEXT NOT NULL UNIQUE, search_key TEXT NOT NULL, terms TEXT NOT NULL);
  CREATE TABLE search_terms (term TEXT NOT NULL, doc INTEGER NOT NULL, PRIMARY KEY(term, doc)) WITHOUT ROWID;
  UPDATE search_index_state SET ready = NOT EXISTS(SELECT 1 FROM canonical_contents), rebuild = EXISTS(SELECT 1 FROM canonical_contents), cursor = '';
`;
export const migrationV38 = `${searchTablesV38}
  CREATE TABLE IF NOT EXISTS storage_compaction (id INTEGER PRIMARY KEY CHECK(id = 1), active INTEGER NOT NULL DEFAULT 0);
  INSERT OR IGNORE INTO storage_compaction(id, active) VALUES (1, 0);
  DROP TRIGGER IF EXISTS aggregation_payload_update;
  CREATE TRIGGER aggregation_payload_update AFTER UPDATE ON aggregation_payloads WHEN OLD.payload IS NOT NEW.payload AND (SELECT active FROM storage_compaction WHERE id = 1) = 0
  BEGIN UPDATE aggregation_clock SET value=value+1; END;
  INSERT OR IGNORE INTO pending_cleanups(task) SELECT 'compact-records' WHERE EXISTS(SELECT 1 FROM aggregation_payloads) OR EXISTS(SELECT 1 FROM canonical_contents);
  CREATE TABLE IF NOT EXISTS import_checkpoints (
    playlist_id TEXT PRIMARY KEY NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    sections TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
  );
  DROP INDEX IF EXISTS idx_movies_category;
  DROP INDEX IF EXISTS idx_series_category;
  DROP INDEX IF EXISTS idx_movies_favorite_sort;
  DROP INDEX IF EXISTS idx_series_favorite_sort;
`;
