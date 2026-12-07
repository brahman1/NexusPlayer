// Local suggestions: pure scoring from the user's own catalog, favorites and viewing history.
// No external service: categories come from aggregation, titles from the provider names.

/** What the app knows about one movie or series the user engaged with. */
export type ViewingTrace = {
  canonicalId: string;
  genres: string[];
  favorite: boolean;
  /** Seconds reached (episodes of a series are summed). */
  watchedSeconds: number;
  completed: boolean;
  plays: number;
  /** Epoch ms of the last viewing, null for a favorite never played. */
  lastAt: number | null;
};

export type Candidate = { canonicalId: string; genres: string[]; score: number };

/** Categories that say nothing about taste: unclassified and hidden system rows. */
export const neutralCategory = (id: string) => id === 'other' || id === 'separator' || id === 'placeholder';

const HALF_LIFE_DAYS = 45;

/** Weight of one title in the taste profile: time spent, completion, replays and favorites, fading with age. */
export function traceWeight(trace: ViewingTrace, now = Date.now()) {
  const minutes = Math.max(0, trace.watchedSeconds) / 60;
  // Zapping (a few minutes) says little; a finished film or several episodes say a lot.
  const engagement = minutes < 5 ? 0 : Math.min(3, Math.log2(1 + minutes / 15)) + (trace.completed ? 1 : 0) + Math.min(2, Math.max(0, trace.plays - 1) * 0.5);
  const ageDays = trace.lastAt === null ? 0 : Math.max(0, (now - trace.lastAt) / 86_400_000);
  return engagement * Math.pow(0.5, ageDays / HALF_LIFE_DAYS) + (trace.favorite ? 3 : 0);
}

/**
 * Genre weights learned from traces, plus the themes the user declared. Each title spreads its
 * weight over its genres so a title with many categories does not dominate. Platform collections
 * count half: they describe where a title comes from, not what it is.
 */
export function tasteProfile(traces: ViewingTrace[], declaredThemes: string[] = [], now = Date.now()) {
  const taste = new Map<string, number>();
  for (const trace of traces) {
    const genres = trace.genres.filter(genre => !neutralCategory(genre));
    const weight = traceWeight(trace, now);
    if (!genres.length || weight <= 0) continue;
    const share = weight / genres.length;
    for (const genre of genres) taste.set(genre, (taste.get(genre) ?? 0) + share * (genre.startsWith('platform:') ? 0.5 : 1));
  }
  for (const theme of declaredThemes) taste.set(theme, (taste.get(theme) ?? 0) + 1);
  return taste;
}

/** The strongest genres, normalised so the best one weighs 1. */
export function topTaste(taste: Map<string, number>, limit = 12) {
  const sorted = [...taste].filter(([, weight]) => weight > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
  const best = sorted[0]?.[1] ?? 1;
  return sorted.map(([genre, weight]) => [genre, Math.round(1000 * weight / best) / 1000] as const);
}

/**
 * Re-ranks so one genre does not fill a whole rail: each further title sharing the main genre
 * of titles already picked loses a little score.
 */
export function diversify<T extends Candidate>(candidates: T[], limit: number, penalty = 0.15) {
  const picked: T[] = [], seen = new Map<string, number>(), pool = [...candidates];
  while (picked.length < limit && pool.length) {
    let bestIndex = 0, bestScore = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const lead = pool[i]!.genres.find(genre => !neutralCategory(genre) && !genre.startsWith('platform:'));
      const adjusted = pool[i]!.score * (1 - penalty * Math.min(4, lead ? seen.get(lead) ?? 0 : 0));
      if (adjusted > bestScore) { bestScore = adjusted; bestIndex = i; }
    }
    const [next] = pool.splice(bestIndex, 1);
    const lead = next!.genres.find(genre => !neutralCategory(genre) && !genre.startsWith('platform:'));
    if (lead) seen.set(lead, (seen.get(lead) ?? 0) + 1);
    picked.push(next!);
  }
  return picked;
}

export const ARTICLES: ReadonlySet<string> = new Set(['the', 'a', 'an', 'le', 'la', 'les', 'l', 'un', 'une', 'el', 'los', 'las', 'il', 'lo', 'gli', 'der', 'die', 'das', 'het', 'de', 'o', 'os', 'as']);
const LINKS = new Set(['de', 'du', 'des', 'of', 'the', 'a', 'la', 'le', 'les', 'di', 'del', 'della', 'da', 'do', 'der', 'en', 'in', 'on', 'au', 'aux', '+']);
// `Fast & Furious` and `Fast and Furious` must meet: conjunctions are ignored when comparing.
export const CONJUNCTIONS: ReadonlySet<string> = new Set(['and', 'et', 'und', 'y', 'e']);
const SEQUEL = /^(?:\d{1,4}|[ivx]{1,5}|part|partie|parte|chapter|chapitre|capitulo|saison|season|vol|volume)$/;
const withoutConjunctions = (words: string[]) => words.filter((word, index) => index === 0 || !CONJUNCTIONS.has(word));

export type Franchise = { prefix: string; article: string | null; ranges: string[] };

/**
 * Franchise of a normalised title (`harry potter et la chambre des secrets` -> `harry potter`,
 * `the matrix reloaded` -> `matrix reloaded`, `rocky ii` -> `rocky`, `fast and furious` -> `fast furious`).
 * `ranges` are the key prefixes to look up (with and without the article or an `and`).
 * Null when the title is too generic to group a franchise.
 */
export function franchisePrefix(searchKey: string): Franchise | null {
  const original = searchKey.split(' ').filter(Boolean);
  const article = original.length > 1 && ARTICLES.has(original[0]!) ? original[0]! : null;
  const words = withoutConjunctions(article ? original.slice(1) : original);
  while (words.length > 1 && SEQUEL.test(words[words.length - 1]!)) words.pop();
  // Two words, or more when the second only links (`casa de papel`, `lord of the rings`).
  let size = Math.min(2, words.length);
  while (size < words.length && size < 4 && LINKS.has(words[size - 1]!)) size++;
  const kept = words.slice(0, size), prefix = kept.join(' ');
  if (!prefix || (size === 1 && prefix.length < 4) || /^\d+$/.test(prefix)) return null;
  const spellings = [prefix, ...kept.length > 1 ? [[kept[0], 'and', ...kept.slice(1)].join(' ')] : []];
  return { prefix, article, ranges: [...new Set(spellings.flatMap(spelling => [spelling, ...article ? [`${article} ${spelling}`] : []]))] };
}

/** Words of a key as a franchise name reads them: no leading article, no `and`. */
export function franchiseWords(key: string) {
  const words = key.split(' ').filter(Boolean);
  return withoutConjunctions(words.length > 1 && ARTICLES.has(words[0]!) ? words.slice(1) : words);
}

/** True when `candidateKey` belongs to the franchise (whole words, article and conjunctions ignored). */
export function inFranchise(candidateKey: string, franchise: Franchise) {
  const stripped = franchiseWords(candidateKey).join(' ');
  return stripped === franchise.prefix || stripped.startsWith(`${franchise.prefix} `);
}

/**
 * The same film often exists as separate identities per language (`Harry Potter and the Prisoner
 * of Azkaban` / `... et le Prisonnier d'Azkaban`): same release year and same franchise means one
 * title, keep the first (best ranked). A row never shows the same title twice either, whatever the
 * years (`Basketball` 2019 and `Basketball` without a year).
 */
export function distinctTitles<T extends { key: string; year: number | null }>(items: T[]) {
  const seen = new Set<string>();
  return items.filter(item => {
    const franchise = franchisePrefix(item.key)?.prefix ?? item.key;
    const title = `\u0000${item.key}`;
    const id = item.year ? `${franchise}\u0000${item.year}` : title;
    if (seen.has(id) || seen.has(title)) return false;
    seen.add(id); seen.add(title);
    return true;
  });
}

/** Inverse frequency: a rare shared category (western) says more than a common one (drama). */
export function genreRarity(count: number, total: number) {
  return Math.log(1 + Math.max(1, total) / Math.max(1, count));
}

/** Score bonus for a release year close to the reference title. */
export function yearCloseness(reference: number | null, candidate: number | null) {
  if (!reference || !candidate) return 0;
  const gap = Math.abs(reference - candidate);
  return gap <= 3 ? 1 : gap <= 8 ? 0.5 : 0;
}
