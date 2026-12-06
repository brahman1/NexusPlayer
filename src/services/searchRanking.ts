import type { SearchResult } from '../repositories/DiscoveryRepository';
import { SEARCH_STOP_WORDS, titleKey } from '../repositories/searchIndex';

/**
 * Relevance of search results, from what the viewer typed and what they watch.
 * Title first: the exact title, then a title that starts with the typed words, then titles carrying
 * them; a result found only through a source name or the genre asked for comes after. Among equals:
 * favorites, what was watched, titles many sources carry, the viewer's languages and countries, and a
 * channel before a film. A programme on air now, or starting soon, comes before later ones.
 */

/** What ranks a result besides its title. */
export type SearchSignals = {
  /** Identity of the result, and of its series for an episode. */
  canonical?: string; parent?: string | null;
  /** Sources carrying it: a title every provider carries is the one most viewers look for. */
  copies?: number; favorite?: boolean; watched?: boolean;
  /** A source in the viewer's languages or countries. */
  preferred?: boolean;
  /** Found through the genre, language or country the words name, not through its title. */
  intentOnly?: boolean;
};
export type SearchCandidateResult = SearchResult & { signals?: SearchSignals };

/** Results kept per group: the screen shows each group as one row. */
export const SEARCH_GROUP_SIZE: Readonly<Record<SearchResult['kind'], number>> = { channel: 20, programme: 20, movie: 40, series: 30, episode: 20 };

const HOUR_MS = 3_600_000;
const unplussed = (word: string) => word.replace(/\+$/, '');
const titleWords = (text: string) => titleKey(text).split(' ').filter(Boolean);
const withoutStopWords = (words: string[]) => {
  const kept = words.filter((word) => !SEARCH_STOP_WORDS.has(unplussed(word)));
  return kept.length ? kept : words;
};
const startsWith = (title: string[], typed: string[], at: number) => typed.every((word, index) =>
  index < typed.length - 1 ? title[at + index] === word : (title[at + index] ?? '').startsWith(word));

/** Forms of the typed words: as typed, and with `plus` after a word written `+` (`canal plus` → `canal+`). */
export function typedForms(query: string): string[][] {
  const words = titleWords(query);
  const merged = words.reduce<string[]>((out, word) => {
    if (word === 'plus' && out.length) out[out.length - 1] = `${out[out.length - 1]}+`; else out.push(word);
    return out;
  }, []);
  return merged.length === words.length ? [words] : [words, merged];
}

function matchTier(typed: string[], title: string[]) {
  if (!typed.length || !title.length) return 0;
  if (typed.join(' ') === title.join(' ')) return 100;
  const looseTyped = typed.map(unplussed), looseTitle = title.map(unplussed);
  if (looseTyped.join(' ') === looseTitle.join(' ')) return 98;
  const joinedTyped = looseTyped.join(''), joinedTitle = looseTitle.join('');
  if (joinedTyped === joinedTitle) return 96;
  if (typed.length <= title.length && startsWith(looseTitle, looseTyped, 0)) return 85;
  if (joinedTyped.length >= 3 && joinedTitle.startsWith(joinedTyped)) return 80;
  for (let at = 1; at + typed.length <= title.length; at++) if (startsWith(looseTitle, looseTyped, at)) return 65;
  if (looseTyped.every((word) => looseTitle.some((titleWord) => titleWord.startsWith(word)))) return 55;
  return 0;
}

/** How well a title answers the typed words, from 0 (not through its title) to 100 (the exact title). */
export function titleMatch(query: string, title: string) {
  const words = titleWords(title);
  let best = 0;
  for (const typed of typedForms(query)) {
    const kept = withoutStopWords(typed), titleKept = withoutStopWords(words);
    const tier = Math.max(matchTier(typed, words), matchTier(kept, titleKept) - 3);
    if (tier <= 0) continue;
    // Closer when the title has fewer words besides the typed ones (`Avatar` before `Avatar : la voie de l'eau`);
    // the whole title typed (`spiderman`) has none.
    best = Math.max(best, tier >= 93 ? tier : tier - Math.min(12, 2 * Math.max(0, titleKept.length - kept.length)));
  }
  return best;
}

function score(item: SearchCandidateResult, query: string, now: number) {
  const signals = item.signals ?? {};
  let value = titleMatch(query, item.title) || (signals.intentOnly ? 40 : 30);
  if (signals.copies && signals.copies > 1) value += Math.min(20, 5 * Math.log2(signals.copies));
  if (signals.favorite) value += 30;
  if (signals.watched) value += 20;
  if (signals.preferred) value += item.kind === 'channel' ? 8 : 4;
  if (item.kind === 'channel') value += 4;
  if (item.kind === 'programme' && item.startsAt) {
    const starts = Date.parse(item.startsAt);
    if (starts <= now) value += 25;
    else if (starts - now <= 3 * HOUR_MS) value += 12;
    else if (starts - now <= 12 * HOUR_MS) value += 6;
  }
  return value;
}

/**
 * Results in the order shown, most relevant first, at most `SEARCH_GROUP_SIZE` per kind. One card per
 * channel name: the copies of a channel in other countries' packages are the same channel to the viewer,
 * and the best of them (their country or language, most sources) stands for them. An episode found only
 * through its series' name is left out when the series is among the results.
 */
export function rankSearchResults(query: string, items: readonly SearchCandidateResult[], now = Date.now()): SearchResult[] {
  // Films and series the typed words name, carried by many sources: a channel named after one of them
  // (`HARRY POTTER`, a 24/7 channel) comes after them.
  const works = items.filter((item) => (item.kind === 'movie' || item.kind === 'series') && (item.signals?.copies ?? 0) >= 5 && titleMatch(query, item.title) >= 80)
    .map((item) => titleWords(item.title).map(unplussed));
  const namedAfterWork = (item: SearchCandidateResult) => item.kind === 'channel' && works.length > 0
    && works.some((work) => { const name = titleWords(item.title).map(unplussed); return name.length <= work.length && name.every((word, at) => work[at] === word); });
  const scored = items.map((item, index) => ({ item, index, value: score(item, query, now) - (namedAfterWork(item) ? 20 : 0) }))
    .sort((a, b) => b.value - a.value || a.index - b.index);
  const series = new Set(items.filter((item) => item.kind === 'series' && item.signals?.canonical).map((item) => item.signals!.canonical!));
  const channels = new Set<string>(), counts = new Map<SearchResult['kind'], number>(), kept: SearchResult[] = [];
  for (const { item } of scored) {
    if (item.kind === 'episode' && item.signals?.parent && series.has(item.signals.parent) && titleMatch(query, item.title) < 55) continue;
    if (item.kind === 'channel') {
      const name = titleWords(item.title).map(unplussed).join(' ');
      if (channels.has(name)) continue;
      channels.add(name);
    }
    const count = counts.get(item.kind) ?? 0;
    if (count >= SEARCH_GROUP_SIZE[item.kind]) continue;
    counts.set(item.kind, count + 1);
    const { signals: _signals, ...result } = item;
    kept.push(result);
  }
  return kept;
}

/** One group per kind of result, in the order of their best result: the first row answers the search. */
export function groupSearchResults(results: readonly SearchResult[]) {
  const groups = new Map<SearchResult['kind'], SearchResult[]>();
  for (const result of results) {
    const group = groups.get(result.kind);
    if (group) group.push(result); else groups.set(result.kind, [result]);
  }
  return [...groups].map(([kind, items]) => ({ kind, items }));
}
