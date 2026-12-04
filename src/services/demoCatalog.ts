import { getDatabase } from '../storage/database';
import { DEMO_MEDIA } from './demoContent';
import { indexProgrammeTitles } from '../repositories/searchIndex';

export { DEMO_MEDIA } from './demoContent';

export const DEMO_PLAYLIST_ID = 'nexus-demo-open-media-v1';

export async function installDemoCatalog() {
  const database = await getDatabase();
  const existing = await database.getFirstAsync<{ id: string }>('SELECT id FROM playlists WHERE id = ?', DEMO_PLAYLIST_ID);
  if (existing) return { installed: false, channels: 1, movies: DEMO_MEDIA.movies.length, series: 1 };

  const now = new Date().toISOString();
  const liveCategory = `${DEMO_PLAYLIST_ID}:live`;
  const movieCategory = `${DEMO_PLAYLIST_ID}:movies`;
  const seriesCategory = `${DEMO_PLAYLIST_ID}:series`;
  const programmeStart = new Date(Date.now() - 15 * 60_000).toISOString();
  const programmeEnd = new Date(Date.now() + 90 * 60_000).toISOString();

  await database.withExclusiveTransactionAsync(async (database) => {
    await database.runAsync(
      `INSERT INTO playlists (id, name, source_kind, endpoint, source_fingerprint, created_at, updated_at,
       last_synced_at, channel_count, sync_status, last_error)
       VALUES (?, ?, 'demo', 'demo://open-media', ?, ?, ?, ?, 1, 'ready', NULL)`,
      DEMO_PLAYLIST_ID,
      'NexusPlayer · Open Media Demo',
      DEMO_PLAYLIST_ID,
      now,
      now,
      now,
    );

    await database.runAsync(
      `INSERT INTO categories (id, playlist_id, name, display_name, sort_name, kind, position) VALUES
       (?, ?, 'Demo Live', 'Demo Live', 'DEMO LIVE', 'live', 0),
       (?, ?, 'Open Movies', 'Open Movies', 'OPEN MOVIES', 'movie', 0),
       (?, ?, 'Open Series', 'Open Series', 'OPEN SERIES', 'series', 0)`,
      liveCategory, DEMO_PLAYLIST_ID,
      movieCategory, DEMO_PLAYLIST_ID,
      seriesCategory, DEMO_PLAYLIST_ID,
    );

    await database.runAsync(
      `INSERT INTO channels (id, playlist_id, category_id, name, display_name, sort_name, stream_url,
       tvg_id, tvg_name, logo_url, language, country, is_favorite, last_watched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'nexus-demo-live', ?, NULL, 'en', 'US', 0, NULL)`,
      DEMO_MEDIA.live.id,
      DEMO_PLAYLIST_ID,
      liveCategory,
      DEMO_MEDIA.live.name,
      DEMO_MEDIA.live.name,
      DEMO_MEDIA.live.name.toUpperCase(),
      DEMO_MEDIA.live.streamUrl,
      DEMO_MEDIA.live.name,
    );

    for (const movie of DEMO_MEDIA.movies) {
      await database.runAsync(
        `INSERT INTO movies (id, playlist_id, category_id, name, display_name, sort_name, stream_url,
         poster_url, plot, release_year, external_id, is_favorite, genre, rating, backdrop_url, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Animation, Open Movie', NULL, ?, ?)`,
        movie.id, DEMO_PLAYLIST_ID, movieCategory, movie.name, movie.name, movie.name.toUpperCase(),
        movie.streamUrl, movie.posterUrl, movie.plot, movie.releaseYear, movie.id, movie.posterUrl, now,
      );
    }

    await database.runAsync(
      `INSERT INTO series (id, playlist_id, category_id, name, display_name, sort_name, poster_url, plot,
       external_id, is_favorite, genre, rating, backdrop_url, release_year, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Animation, Open Movie', NULL, ?, 2006, ?)`,
      DEMO_MEDIA.series.id, DEMO_PLAYLIST_ID, seriesCategory, DEMO_MEDIA.series.name,
      DEMO_MEDIA.series.name, DEMO_MEDIA.series.name.toUpperCase(), DEMO_MEDIA.series.posterUrl,
      DEMO_MEDIA.series.plot, DEMO_MEDIA.series.id, DEMO_MEDIA.series.posterUrl, now,
    );

    for (const [id, episodeNumber, name, streamUrl] of DEMO_MEDIA.series.episodes) {
      await database.runAsync(
        `INSERT INTO episodes (id, series_id, season_number, episode_number, name, display_name, sort_name,
         stream_url, duration_seconds) VALUES (?, ?, 1, ?, ?, ?, ?, ?, NULL)`,
        id, DEMO_MEDIA.series.id, episodeNumber, name, name, name.toUpperCase(), streamUrl,
      );
    }

    await database.runAsync(
      `INSERT INTO epg_programmes (id, playlist_id, channel_tvg_id, title, description, starts_at, ends_at)
       VALUES (?, ?, 'nexus-demo-live', ?, ?, ?, ?)`,
      'demo-epg-big-buck-bunny', DEMO_PLAYLIST_ID, 'Big Buck Bunny · Open movie demo',
      'Openly licensed demonstration content for player review.', programmeStart, programmeEnd,
    );
    await indexProgrammeTitles(database, ['Big Buck Bunny · Open movie demo']);
  });

  return { installed: true, channels: 1, movies: DEMO_MEDIA.movies.length, series: 1 };
}
