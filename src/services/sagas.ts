import { titleKey } from '../repositories/searchIndex';
import { ARTICLES, CONJUNCTIONS, franchisePrefix, franchiseWords as nameWords } from './recommendations';

/**
 * Sagas without an external database: films sharing a franchise name (`john wick`, `harry potter`),
 * one of them numbered or split in parts. A shared name alone is often a remake (`A Star Is Born`) or
 * another film (`Robin Hood`), so a saga needs a sequel mark after its name.
 */
export type SagaTitle = { key: string; year: number | null };
export type SagaMember = SagaTitle & { id: string };
export type Saga = { prefix: string; films: number; latest: number | null; members: SagaMember[] };

// `2` to `9`, Roman numerals and parts. `1` says nothing and `13` is often part of the name (`Apollo 13`).
const MARKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'part', 'partie', 'parte', 'chapter', 'chapitre', 'capitulo'];
const MARK = new Set(MARKS);
/** The same test for SQLite, on `' ' || search_key || ' '`: keeps the few titles that may carry a mark. */
export const SAGA_MARK_GLOBS: readonly string[] = [...new Set(MARKS.map((mark) => /^\d$/.test(mark) ? '* [2-9] *' : `* ${mark} *`))];
// Match replays (`Real Madrid vs ...`, `... Bath Rugby 05 01`) are numbered too, but not a saga.
const EVENT = /(?:^| )vs?(?= \S)| \d{1,2} \d{1,2}(?: \d{2,4})?$/;

// `... Deathly Hallows Part 1`, `... Dead Reckoning Part One`: a part at the end, whatever comes between.
const LAST_PART = /(?:^| )(?:part|partie|parte|chapter|chapitre|capitulo) (?:\d{1,2}|[ivx]{1,4}|one|two|three|un|deux|trois|uno|dos|tres)$/;

/**
 * The franchise a title opens or continues. `core`: the bare name (`john wick`) or a numbered one
 * (`john wick 2`, `... part 1`); a number further on (`We Are Not Angels 2`) belongs to another name.
 * `marked`: core and numbered.
 */
export function sagaOf(key: string): { prefix: string; ranges: string[]; core: boolean; marked: boolean; name: string[] } | null {
  const franchise = franchisePrefix(key);
  // A name starting with a number counts things (`3 Days 2 Nights`) rather than films.
  if (!franchise || /^\d/.test(franchise.prefix) || EVENT.test(key)) return null;
  const words = nameWords(key), size = franchise.prefix.split(' ').length;
  const numbered = MARK.has(words[size] ?? ''), part = LAST_PART.test(key);
  // The saga name this title gives: its name before the number or the part.
  const name = numbered || words.length === size ? words.slice(0, size) : part ? words.slice(0, -2) : words;
  return { prefix: franchise.prefix, ranges: franchise.ranges, core: numbered || part || words.length === size, marked: numbered || part, name };
}

const startsWith = (words: readonly string[], name: readonly string[]) => name.every((word, index) => words[index] === word);
function sharedStart(a: string[], b: string[]) {
  let size = 0;
  while (size < a.length && a[size] === b[size]) size++;
  return a.slice(0, size);
}

/** Films of one saga: one per year (copies in other languages share it), and one per title without a year. */
export function sagaFilmCount(titles: readonly SagaTitle[]) {
  const years = new Set<number>(), dated = new Set<string>(), undated = new Set<string>();
  for (const title of titles) {
    if (title.year) { years.add(title.year); dated.add(title.key); } else undated.add(title.key);
  }
  return years.size + [...undated].filter((key) => !dated.has(key)).length;
}

/**
 * Sagas among titles of the same names: three films or more, two of them the bare or numbered name
 * (`Dune`, `Dune Part Two`), one numbered at least (the same bare name twice is a remake).
 */
export function groupSagas(titles: readonly SagaMember[], minimum = 3): Saga[] {
  const groups = new Map<string, { members: SagaMember[]; core: SagaTitle[]; names: string[][]; marked: boolean }>();
  for (const title of titles) {
    const saga = sagaOf(title.key);
    if (!saga) continue;
    const group = groups.get(saga.prefix) ?? { members: [], core: [], names: [], marked: false };
    group.members.push(title);
    if (saga.core) { group.core.push(title); group.names.push(saga.name); }
    group.marked ||= saga.marked;
    groups.set(saga.prefix, group);
  }
  const sagas: Saga[] = [];
  for (const group of groups.values()) {
    if (!group.marked || sagaFilmCount(group.core) < 2) continue;
    // The name the numbered titles share (`back to the future`), so `Back to Black` stays out of it.
    const name = group.names.reduce(sharedStart);
    const members = group.members.filter((item) => startsWith(nameWords(item.key), name));
    const films = sagaFilmCount(members);
    if (films < minimum) continue;
    const latest = members.reduce<number | null>((best, item) => item.year && (!best || item.year > best) ? item.year : best, null);
    sagas.push({ prefix: name.join(' '), films, latest, members });
  }
  return sagas;
}

const NUMBERING = new Set(['part', 'partie', 'parte', 'chapter', 'chapitre', 'capitulo', 'episode', 'vol', 'volume']);

/** A saga as its home card shows it: the film the card opens, the saga's name (`fast furious`), its films the viewer can play. */
export type SagaPick = { id: string; name: string; films: number };

/**
 * The saga's name as a title writes it: `Fast & Furious` in `Fast & Furious 5` for `fast furious`,
 * `Spider-Man` in `Spider-Man: No Way Home`, `The Matrix` in `The Matrix Reloaded`. A leading article
 * and a conjunction are not part of the name but stay in the words shown. Else the name, capitalized.
 */
export function sagaTitle(title: string, name: string) {
  const wanted = name.split(' ').filter(Boolean);
  // Said without the word its films are numbered with (`Twilight, chapitre 2`) or a `the movie` (`Pokémon, le film`).
  while (wanted.length > 1 && NUMBERING.has(wanted[wanted.length - 1]!)) wanted.pop();
  if (wanted.length > 2 && /^(?:film|movie)$/.test(wanted[wanted.length - 1]!) && ARTICLES.has(wanted[wanted.length - 2]!)) wanted.splice(-2);
  const tokens = title.trim().split(/\s+/), words = titleKey(title).split(' ').filter(Boolean).length;
  const found: string[] = [];
  for (let at = 0; at < tokens.length && found.length < wanted.length; at++) {
    for (const word of titleKey(tokens[at]!).split(' ').filter(Boolean)) {
      // The same words franchiseWords leaves out: a leading article, a conjunction after the first word.
      if (found.length === 0 && at === 0 && words > 1 && ARTICLES.has(word)) continue;
      if (found.length > 0 && CONJUNCTIONS.has(word)) continue;
      found.push(word);
    }
    if (found.length >= wanted.length) {
      const shown = tokens.slice(0, at + 1).join(' ').replace(/[\s,:;\-–—]+$/u, '');
      if (found.length === wanted.length && found.every((word, index) => word === wanted[index]) && shown) return shown;
    }
  }
  return wanted.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

/**
 * The film a saga card opens: the first one by year not watched yet (copies the viewer can play
 * first), else the first one.
 */
export function sagaEntry(members: readonly SagaMember[], watched: ReadonlySet<string>, playable: ReadonlySet<string> = new Set()) {
  const byYear = [...members].sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || Number(playable.has(b.id)) - Number(playable.has(a.id)) || a.key.localeCompare(b.key));
  const watchedYears = new Set(byYear.filter((item) => watched.has(item.id)).map((item) => item.year ?? item.key));
  return byYear.find((item) => !watchedYears.has(item.year ?? item.key)) ?? byYear[0] ?? null;
}
