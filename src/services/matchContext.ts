import type { SportMatch } from './sportEvents';

/**
 * The match the viewer opened from « Matchs du jour » or the home: the player offers its other channels
 * (another language, another provider) without going back to the list. Held in memory only.
 */
let watching: SportMatch | null = null;

export function watchMatch(match: SportMatch | null) { watching = match; }

/** The match being watched when the station shows it, else null. */
export function matchShowing(stationId: string): SportMatch | null {
  return watching?.versions.some((version) => version.station.id === stationId) ? watching : null;
}
