/**
 * New episodes of a series: the ones a sync brought after the last episode known before it.
 * An episode uploaded again (new id, same number) or a gap filled earlier in the series is not news:
 * whoever follows the series waits for what comes after what they have.
 */
export type EpisodeNumber = { season: number; episode: number };

/** How long a found episode is shown as new. */
export const SERIES_NEWS_DAYS = 21;

const numbered = (item: EpisodeNumber) => item.season >= 0 && item.episode > 0;
const after = (a: EpisodeNumber, b: EpisodeNumber) => a.season > b.season || (a.season === b.season && a.episode > b.episode);

/** The first new episode and how many there are, or null (nothing new, or the series was never read). */
export function episodesAfter(before: EpisodeNumber[], now: EpisodeNumber[]): (EpisodeNumber & { count: number }) | null {
  const known = before.filter(numbered);
  if (!known.length) return null;
  const last = known.reduce((latest, item) => after(item, latest) ? item : latest);
  const added = new Map<string, EpisodeNumber>();
  for (const item of now) if (numbered(item) && after(item, last)) added.set(`${item.season}:${item.episode}`, item);
  if (!added.size) return null;
  const first = [...added.values()].reduce((earliest, item) => after(earliest, item) ? item : earliest);
  return { season: first.season, episode: first.episode, count: added.size };
}
