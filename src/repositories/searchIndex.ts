import type { getDatabase } from '../storage/database';

type DB = Awaited<ReturnType<typeof getDatabase>>;

/**
 * Word index of the aggregated catalog: every word of an identity's title and of the names its
 * sources carry, without accents or case. A search reads the identities whose words start with
 * each typed word from the (term, search_key, canonical_id) key instead of reading every source's JSON.
 * A plain table (no FTS module): the same rows work in node:sqlite tools and in other stores.
 */
const MAX_TERMS = 64;
const MAX_LENGTH = 40;
const CHUNK = 400;

/** Words of a text as the index stores them (same folding as aggregation keys). */
export function searchWords(text: string) {
  return text.normalize('NFKD').replace(/[\u0300-\u036f\u064B-\u065F\u0670]/g, '').replace(/[أإآ]/g, 'ا').toLowerCase()
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(word => word.slice(0, MAX_LENGTH));
}

/** A title as aggregation stores it in `search_key` (`CANAL+ Sport` → `canal+ sport`): same folding as aggregation keys. */
export function titleKey(text: string) {
  return text.normalize('NFKD').replace(/[̀-ًͯ-ٰٟ]/g, '').replace(/[أإآ]/g, 'ا').toLowerCase()
    .replace(/[^\p{L}\p{N}+]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

/** Words viewers type that titles often leave out or write otherwise (`Fast & Furious`, `L'Équipe`): never required. */
export const SEARCH_STOP_WORDS: ReadonlySet<string> = new Set(['a', 'an', 'and', 'the', 'of', 'et', 'le', 'la', 'les', 'l', 'de', 'des', 'du', 'd', 'un', 'une',
  'el', 'los', 'las', 'il', 'lo', 'di', 'der', 'die', 'das', 'und']);

/**
 * Typed words a title must carry, for the word index: stop words and a `plus` after another word
 * (`canal plus` for `CANAL+`) are left out, unless nothing else was typed.
 */
export function requiredSearchWords(query: string) {
  const words = searchWords(query);
  const required = words.filter((word, at) => !SEARCH_STOP_WORDS.has(word) && !(word === 'plus' && at > 0));
  return required.length ? required : words;
}

/** The typed title without spaces, `plus` written `+` (`spider man`, `canal plus` → `spiderman`, `canal+`), compared with `replace(search_key,' ','')`. */
export function joinedTitleKey(query: string) {
  return titleKey(query).split(' ').map((word, at) => word === 'plus' && at > 0 ? '+' : word).join('');
}

/** The keys from `key` (included) to the first key that does not start with it (excluded). */
export function prefixRange(key: string): [string, string] {
  const chars = [...key];
  const last = chars.pop()!.codePointAt(0)!;
  return [key, chars.join('') + String.fromCodePoint(last + 1)];
}

export function indexTerms(texts: readonly (string | null | undefined)[]) {
  const terms = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const word of searchWords(text)) {
      terms.add(word);
      if (terms.size >= MAX_TERMS) return [...terms];
    }
  }
  return [...terms];
}

/** One index condition per typed word: a word matches the words it starts, a single letter only itself. */
export function termRanges(query: string, max = 10) {
  return [...new Set(searchWords(query))].slice(0, max).map(word => {
    const chars = [...word];
    if (chars.length < 2) return { sql: 'term=?', params: [word] };
    return { sql: 'term>=? AND term<?', params: prefixRange(word) };
  });
}

async function writeRows(db: DB, head: string, tail: string, rows: readonly (readonly string[])[]) {
  if (!rows.length) return;
  const width = rows[0]!.length, size = Math.floor(4000 / width), tuple = `(${Array(width).fill('?').join(',')})`;
  for (let at = 0; at < rows.length; at += size) {
    const part = rows.slice(at, at + size);
    await db.runAsync(`${head}${part.map(() => tuple).join(',')}${tail}`, ...part.flat());
  }
}

const words = (terms: string) => terms ? terms.split(' ') : [];

/** Source properties a search can ask for (`football arabe 4K`): stored as index words typing cannot produce. */
export type SearchFacet = 'language' | 'country' | 'quality';
export const SEARCH_FACETS: readonly SearchFacet[] = ['language', 'country', 'quality'];
/** Index word of a source property, or of a category the identity is assigned to (`sports`). */
export function facetTerm(facet: SearchFacet | 'category', value: string) {
  return `~${facet}:${value.toLowerCase().replace(/\s+/g, '_')}`;
}
const jsonArray = (json: string | null): unknown[] => {
  try { const parsed: unknown = JSON.parse(json ?? '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
};
/**
 * Words of an identity from its title, its sources' `[name, language, country, quality]` and its
 * categories: title and name words, then every language, country and quality any source carries (a
 * superset of exact matches), then its categories.
 */
function identityTerms(title: string, json: string | null, categories: string | null) {
  const sources = jsonArray(json).filter((values): values is unknown[] => Array.isArray(values));
  const names = sources.map(values => values[0]).filter(name => name != null).map(String).join(' ');
  const facets = new Set<string>();
  for (const values of sources) {
    SEARCH_FACETS.forEach((facet, at) => { const value = values[at + 1]; if (typeof value === 'string' && value) facets.add(facetTerm(facet, value)); });
  }
  for (const category of jsonArray(categories)) if (typeof category === 'string' && category) facets.add(facetTerm('category', category));
  return [...indexTerms([title, names]), ...facets];
}

/**
 * Brings the words of these identities in line with their current title, sources and categories. Each
 * word carries the identity's title key, so matches can be put in title order from the index alone.
 * `search_documents` keeps each identity's current words: only rows that changed are written, and a
 * reindex that keeps names and titles unchanged writes nothing.
 */
export async function refreshSearchTerms(db: DB, ids: Iterable<string>) {
  const all = [...new Set(ids)];
  for (let i = 0; i < all.length; i += CHUNK) {
    const chunk = all.slice(i, i + CHUNK), marks = chunk.map(() => '?').join(',');
    const rows = await db.getAllAsync<{ id: string; title: string; search_key: string; sources: string | null; categories: string | null }>(`SELECT c.id,c.title,c.search_key,
      (SELECT json_group_array(json_array(json_extract(s.raw_json,'$.name'),json_extract(s.normalized_json,'$.language'),
        json_extract(s.normalized_json,'$.country'),json_extract(s.normalized_json,'$.quality'))) FROM aggregation_sources s WHERE s.canonical_id=c.id) AS sources,
      (SELECT json_group_array(DISTINCT a.category_id) FROM canonical_assignments a WHERE a.canonical_id=c.id) AS categories
      FROM canonical_contents c WHERE c.id IN(${marks})`, ...chunk);
    const stored = new Map((await db.getAllAsync<{ canonical_id: string; search_key: string; terms: string }>(`SELECT canonical_id,search_key,terms FROM search_documents WHERE canonical_id IN(${marks})`, ...chunk))
      .map(row => [row.canonical_id, row]));
    const removed: [string, string, string][] = [], added: [string, string, string][] = [], documents: [string, string, string][] = [], gone: string[] = [];
    for (const row of rows) {
      const before = stored.get(row.id), terms = identityTerms(row.title, row.sources, row.categories);
      stored.delete(row.id);
      const joined = terms.join(' ');
      if (before?.search_key === row.search_key && before.terms === joined) continue;
      const kept = before?.search_key === row.search_key ? new Set(words(before.terms)) : new Set<string>();
      const wanted = new Set(terms);
      if (before) for (const term of words(before.terms)) if (!kept.has(term) || !wanted.has(term)) removed.push([term, before.search_key, row.id]);
      for (const term of terms) if (!kept.has(term)) added.push([term, row.search_key, row.id]);
      documents.push([row.id, row.search_key, joined]);
    }
    // Left in `stored`: identities that no longer exist.
    for (const before of stored.values()) {
      for (const term of words(before.terms)) removed.push([term, before.search_key, before.canonical_id]);
      gone.push(before.canonical_id);
    }
    await writeRows(db, 'DELETE FROM search_terms WHERE (term,search_key,canonical_id) IN(VALUES', ')', removed);
    await writeRows(db, 'INSERT OR IGNORE INTO search_terms(term,search_key,canonical_id) VALUES', '', added);
    await writeRows(db, 'INSERT OR REPLACE INTO search_documents(canonical_id,search_key,terms) VALUES', '', documents);
    if (gone.length) await db.runAsync(`DELETE FROM search_documents WHERE canonical_id IN(${gone.map(() => '?').join(',')})`, ...gone);
  }
}



/** Words of guide programme titles: titles repeat across days and channels, so they are indexed once. */
export async function indexProgrammeTitles(db: DB, titles: Iterable<string>) {
  const pairs: [string, string][] = [];
  for (const title of new Set(titles)) for (const term of indexTerms([title])) pairs.push([term, title]);
  await writeRows(db, 'INSERT OR IGNORE INTO epg_title_terms(term,title) VALUES', '', pairs);
}
/** Drops words of titles no programme carries any more (after a guide refresh). */
export async function pruneProgrammeTitles(db: DB) {
  await db.runAsync('DELETE FROM epg_title_terms WHERE NOT EXISTS(SELECT 1 FROM epg_programmes p WHERE p.title=epg_title_terms.title)');
}

let programmesReady = false;
async function programmeIndexReady(db: DB) {
  if (!programmesReady) programmesReady = Boolean((await db.getFirstAsync<{ ready: number }>('SELECT programmes_ready AS ready FROM search_index_state WHERE id=1').catch(() => null))?.ready);
  return programmesReady;
}

const PROGRAMMES_SHOWN = 20;
/**
 * Guide programmes whose title words start with the typed words (former substring scan until indexed),
 * not yet ended: those on air first, then by start, once per title and channel (a daily show is its
 * next airing, not a week of them). `subtitle` is the guide's channel id.
 */
export async function searchProgrammes(db: DB, text: string, now = new Date().toISOString()) {
  type Programme = { id: string; title: string; subtitle: string; startsAt: string; endsAt: string };
  const select = 'SELECT id,title,channel_tvg_id AS subtitle,starts_at AS startsAt,ends_at AS endsAt FROM epg_programmes';
  const order = `AND ends_at>? ORDER BY starts_at>?,starts_at,id LIMIT ${PROGRAMMES_SHOWN * 3}`;
  let rows: Programme[];
  if (await programmeIndexReady(db)) {
    const ranges = termRanges(requiredSearchWords(text).join(' '));
    if (!ranges.length) return [];
    rows = await db.getAllAsync<Programme>(`${select} WHERE title IN(${ranges.map(range => `SELECT title FROM epg_title_terms WHERE ${range.sql}`).join(' INTERSECT ')}) ${order}`,
      ...ranges.flatMap(range => range.params), now, now);
  } else {
    const escaped = text.trim().replace(/[\\%_]/g, '\\$&');
    if (!escaped) return [];
    rows = await db.getAllAsync<Programme>(`${select} WHERE title LIKE ? ESCAPE '\\' ${order}`, `%${escaped}%`, now, now);
  }
  const seen = new Set<string>();
  return rows.filter(row => {
    const airing = `${row.title}\u0000${row.subtitle}`;
    if (seen.has(airing)) return false;
    seen.add(airing);
    return true;
  }).slice(0, PROGRAMMES_SHOWN);
}

/** Indexes the titles of a guide stored before the programme word index; returns how many. */
export async function buildProgrammeIndex(db: DB, transaction: (task: (tx: DB) => Promise<void>) => Promise<void>) {
  if (await programmeIndexReady(db)) return 0;
  const titles = (await db.getAllAsync<{ title: string }>('SELECT DISTINCT title FROM epg_programmes')).map(row => row.title);
  for (let at = 0; at < titles.length; at += 2000) await transaction(tx => indexProgrammeTitles(tx, titles.slice(at, at + 2000)));
  await db.runAsync('UPDATE search_index_state SET programmes_ready=1 WHERE id=1');
  programmesReady = true;
  return titles.length;
}

let ready = false;
/** True once every identity has its words (always for catalogs aggregated after this index existed). */
export async function searchIndexReady(db: DB) {
  if (!ready) ready = Boolean((await db.getFirstAsync<{ ready: number }>('SELECT ready FROM search_index_state WHERE id=1').catch(() => null))?.ready);
  return ready;
}

/** Indexes catalogs aggregated before the word index, a few hundred identities per transaction; returns how many. */
export async function buildSearchIndex(db: DB, transaction: (task: (tx: DB) => Promise<void>) => Promise<void>, pause: () => Promise<void>) {
  if (await searchIndexReady(db)) return 0;
  let indexed = 0;
  let after = (await db.getFirstAsync<{ cursor: string }>('SELECT cursor FROM search_index_state WHERE id=1'))?.cursor ?? '';
  for (;;) {
    const ids = (await db.getAllAsync<{ id: string }>('SELECT id FROM canonical_contents WHERE id>? ORDER BY id LIMIT ?', after, CHUNK)).map(row => row.id);
    if (!ids.length) break;
    await transaction(async tx => {
      await refreshSearchTerms(tx, ids);
      await tx.runAsync('UPDATE search_index_state SET cursor=? WHERE id=1', ids.at(-1)!);
    });
    after = ids.at(-1)!;
    indexed += ids.length;
    await pause();
  }
  await db.runAsync("UPDATE search_index_state SET ready=1,cursor='' WHERE id=1");
  ready = true;
  return indexed;
}
