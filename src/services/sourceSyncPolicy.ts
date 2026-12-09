import type { Playlist } from '../types/domain';

/**
 * Event channels are renamed every day (the match, its time): an Xtream source that refreshes its channels
 * only (films and series not loaded) does so after 3 hours at most, a download of a few megabytes.
 */
export const LIVE_REFRESH_HOURS = 3;

/** How often a source is refreshed: the viewer's interval, or 3 hours for channels alone. */
export function refreshIntervalHours(playlist: Playlist, intervalHours: number, channelsOnly: boolean) {
  if (intervalHours <= 0) return intervalHours;
  return playlist.sourceKind === 'xtream' && channelsOnly ? Math.min(intervalHours, LIVE_REFRESH_HOURS) : intervalHours;
}

export function isSourceStale(
  playlist: Playlist,
  now: number,
  intervalHours: number,
) {
  if (intervalHours <= 0 || playlist.syncStatus === 'syncing') return false;
  if (playlist.sourceKind !== 'xtream' && playlist.sourceKind !== 'm3u-url') return false;
  if (!playlist.endpoint || !playlist.lastSyncedAt) return Boolean(playlist.endpoint);
  const lastSync = Date.parse(playlist.lastSyncedAt);
  return !Number.isFinite(lastSync) || now - lastSync >= intervalHours * 60 * 60 * 1000;
}
