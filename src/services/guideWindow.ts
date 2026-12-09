/**
 * The most of a guide the database keeps: from a day ago to a week ahead. A provider guide often lists two weeks
 * for every channel it has, and the programmes outside were most of its rows; the screens and replay never read them.
 * Xtream guides keep less (`xtreamGuide.ts`: the evening already started and the next two days).
 */
export const GUIDE_KEPT_PAST_MS = 24 * 60 * 60 * 1000;
export const GUIDE_KEPT_AHEAD_MS = 7 * 24 * 60 * 60 * 1000;

/** The window kept at `now`, as the ISO times programmes are stored with. */
export function guideKeptWindow(now: number) {
  return { from: new Date(now - GUIDE_KEPT_PAST_MS).toISOString(), until: new Date(now + GUIDE_KEPT_AHEAD_MS).toISOString() };
}
