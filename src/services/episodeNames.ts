type Translate = (fr: string, en: string) => string;

// A provider's language tag in front of a name: `MU - `, `FR| `, `[VF] `, `(DE) - `.
const TAG = /^\s*(?:\[[^\]]{1,12}\]|\([^)]{1,12}\)|(?:[A-Z]{2}|MULTI|VF|VO|VOST|VOSTFR))\s*[-|:]?\s+/;
// Season and episode numbers written into the name: `S01E01`, `S1 E1`, `1x01`.
const NUMBERS = /\bS\s?\d{1,2}\s?[-.]?\s?E\s?\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/gi;
const EDGES = /^[\s\-–—|:·.,]+|[\s\-–—|:·.,]+$/g;
const GENERIC = /^(?:episode|épisode|episodio|folge|ep\.?)\s*\d+$/i;
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What an episode is called, without what the screen already says: the provider's tag, the series name
 * and the season and episode numbers (`MU - Money Heist - S01E01 - Episode 1` gives « Épisode 1 »).
 * An episode left without a title of its own is « Épisode N ».
 */
export function episodeTitle(name: string, seriesNames: readonly (string | null | undefined)[], episode: number, tx: Translate) {
  let text = name.replace(TAG, '');
  for (const series of seriesNames) if (series?.trim()) text = text.replace(new RegExp(escape(series.trim()), 'gi'), ' ');
  text = text.replace(NUMBERS, ' ').replace(/\s+[-–—|:·]\s*(?=[-–—|:·])/g, ' ').replace(EDGES, '').replace(/\s{2,}/g, ' ');
  if (text && !GENERIC.test(text)) return text;
  return episode > 0 ? tx(`Épisode ${episode}`, `Episode ${episode}`) : name.trim();
}

/**
 * An episode on a card that does not show its numbers elsewhere: « S1 E3 · Le braquage », or « S1 E3 » alone
 * when its name says nothing more than the series and the numbers.
 */
export function episodeLine(name: string, seriesNames: readonly (string | null | undefined)[], season: number, episode: number, tx: Translate) {
  const numbers = season >= 0 && episode > 0 ? `S${season} E${episode}` : null;
  const title = episodeTitle(name, seriesNames, episode, tx);
  const own = title !== tx(`Épisode ${episode}`, `Episode ${episode}`) ? title : null;
  return [numbers, own].filter(Boolean).join(' · ') || title;
}

/**
 * The titles of a season's episodes. A name every episode shares is the series' own (the provider's
 * name for it, `Money Heist` on a page titled « La casa de papel »): those are numbered instead.
 */
export function episodeTitles<T extends { name: string; episode_number: number }>(episodes: readonly T[], seriesNames: readonly (string | null | undefined)[], tx: Translate) {
  const titles = episodes.map((episode) => episodeTitle(episode.name, seriesNames, episode.episode_number, tx));
  const counts = new Map<string, number>();
  for (const title of titles) counts.set(title.toLowerCase(), (counts.get(title.toLowerCase()) ?? 0) + 1);
  return titles.map((title, index) => {
    const number = episodes[index]!.episode_number;
    return episodes.length > 1 && number > 0 && counts.get(title.toLowerCase()) === episodes.length ? tx(`Épisode ${number}`, `Episode ${number}`) : title;
  });
}
