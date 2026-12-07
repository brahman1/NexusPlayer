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

async function writeRows(db: DB, head: string, tail: string, rows: readonly (readonly (string | number)[])[]) {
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

/** Title, title key, sources' `[name, language, country, quality]` and categories of these identities (at most CHUNK). */
function identityRows(db: DB, ids: readonly string[]) {
  return db.getAllAsync<{ id: string; title: string; search_key: string; sources: string | null; categories: string | null }>(`SELECT c.id,c.title,c.search_key,
      (SELECT json_group_array(json_array(json_extract(s.raw_json,'$.name'),json_extract(s.normalized_json,'$.language'),
        json_extract(s.normalized_json,'$.country'),json_extract(s.normalized_json,'$.quality'))) FROM aggregation_sources s WHERE s.canonical_id=c.id) AS sources,
      (SELECT json_group_array(DISTINCT a.category_id) FROM canonical_assignments a WHERE a.canonical_id=c.id) AS categories
      FROM canonical_contents c WHERE c.id IN(${ids.map(() => '?').join(',')})`, ...ids);
}

/**
 * Brings the words of these identities in line with their current title, sources and categories. Each
 * word carries the identity's title key, so matches can be put in title order from the index alone.
 * `search_documents` keeps each identity's current words: only rows that changed are written, and a
 * reindex that keeps names and titles unchanged writes nothing.
 */
export async function refreshSearchTerms(db: DB, ids: Iterable<string>) {
  const list = [...ids];
  // Changes during a rebuild are replayed on the new index when it replaces the old one (a rebuild
  // started over at each change never ended while movie details arrived). An index that cannot be read
  // is written by its rebuild alone, which reads identities once it starts.
  if (rebuilding) for (const id of list) changedMeanwhile.add(id);
  if (await searchIndexReady(db)) await writeSearchTerms(db, list);
}

async function writeSearchTerms(db: DB, ids: Iterable<string>) {
  const all = [...new Set(ids)];
  for (let i = 0; i < all.length; i += CHUNK) {
    const chunk = all.slice(i, i + CHUNK), marks = chunk.map(() => '?').join(',');
    const rows = await identityRows(db, chunk);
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
/** Set by a stale mark that made the index unreadable: only the rebuild makes it readable again. */
let awaitingRebuild = false;
/** Moves at each stale mark: a rebuild in progress starts over, and an older read of `ready` is ignored. */
let generation = 0;
/** True from the first identity a rebuild reads until its index replaces the old one. */
let rebuilding = false;
/** Identities changed while the index waits for or undergoes a rebuild: replayed on the new index. */
const changedMeanwhile = new Set<string>();
/** True once every identity has its words (always for catalogs aggregated after this index existed). */
export async function searchIndexReady(db: DB) {
  if (!ready && !awaitingRebuild) {
    const asked = generation;
    const value = Boolean((await db.getFirstAsync<{ ready: number }>('SELECT ready FROM search_index_state WHERE id=1').catch(() => null))?.ready);
    // Another connection can still read ready=1 while a stale mark waits for its commit: only the
    // rebuild that follows may make the index readable again.
    if (value && asked === generation && !awaitingRebuild) ready = true;
  }
  return ready;
}

/**
 * The index is rebuilt once the pass is over instead of batch by batch (see `buildSearchIndex`). It stays
 * readable meanwhile, without this pass's changes, unless it has nothing worth reading (`readable` false:
 * an empty index, as in a first import), when searches read the former scan until the rebuild.
 */
export async function markSearchIndexStale(db: DB, readable: boolean) {
  generation++;
  if (!readable) { awaitingRebuild = true; ready = false; }
  await db.runAsync(`UPDATE search_index_state SET rebuild=1${readable ? '' : ',ready=0'} WHERE id=1`);
}

const STAGED = 'search_terms_staged';
const NEXT_TERMS = 'search_terms_next';
const NEXT_DOCUMENTS = 'search_documents_next';
/** Identities whose words are staged per transaction. */
const STAGE_BATCH = CHUNK * 10;
/** Words sorted and written per transaction (a few MB of sort memory). */
const SORT_GROUP = 50_000;
/**
 * Sort bucket of an index word: its first character, the first two when it is not ASCII (one Arabic
 * letter can start a quarter of a catalog's words), or the whole word for a facet (`~language:fr`).
 * Buckets never overlap and sort like their words: when a key is the start of another, it is the only
 * word of its bucket (`é` and `éa…`), so every word of a lower key sorts before every word of a higher one.
 */
function sortBucket(term: string) {
  if (term.startsWith('~')) return term;
  const [first = '', second = ''] = term;
  return first.charCodeAt(0) < 0x80 ? first : first + second;
}

type Transaction = (task: (tx: DB) => Promise<void>) => Promise<void>;
export type SearchIndexBuild = { identities: number; stagingMs: number; writingMs: number; swapMs: number; replayed: number; attempts: number };

/**
 * Indexes every identity again, beside the index searches keep reading, then replaces it in one
 * transaction (a catalog aggregated before the word index, or after a pass left it stale). Words are
 * staged in arrival order, appended to their sort bucket, then written in index order a group of buckets
 * at a time: updating the index batch by batch dirtied most of its pages at every commit (64 s for
 * 125,000 identities on a PC, against 13 s), and sorting the whole catalog at once held every word in
 * memory (190 MB). Returns null when the index needs no rebuild.
 */
export async function buildSearchIndex(db: DB, transaction: Transaction, pause: () => Promise<void>): Promise<SearchIndexBuild | null> {
  const state = await db.getFirstAsync<{ ready: number; rebuild: number }>('SELECT ready,rebuild FROM search_index_state WHERE id=1');
  if (state?.ready && !state.rebuild && !awaitingRebuild) return null;
  const build: SearchIndexBuild = { identities: 0, stagingMs: 0, writingMs: 0, swapMs: 0, replayed: 0, attempts: 0 };
  rebuilding = true;
  try {
    for (;;) {
      const started = generation;
      build.attempts++;
      const identities = await stageAndWriteIndex(db, transaction, pause, () => generation !== started, build);
      if (identities === null) continue;
      const swapAt = Date.now();
      let replaced = false, replayed: string[] = [];
      await transaction(async tx => {
        if (generation !== started) return;
        // Changes made since their identities were staged join the new index in the transaction that
        // makes it the index: a kill in between cannot leave them with their former words.
        replayed = [...changedMeanwhile];
        await tx.execAsync(`DROP TABLE IF EXISTS search_terms_old; DROP TABLE IF EXISTS search_documents_old;
          ALTER TABLE search_terms RENAME TO search_terms_old; ALTER TABLE ${NEXT_TERMS} RENAME TO search_terms;
          ALTER TABLE search_documents RENAME TO search_documents_old; ALTER TABLE ${NEXT_DOCUMENTS} RENAME TO search_documents;
          DROP TABLE ${STAGED};`);
        await writeSearchTerms(tx, replayed);
        await tx.runAsync("UPDATE search_index_state SET ready=1,rebuild=0,cursor='' WHERE id=1");
        replaced = true;
      });
      if (!replaced) continue;
      for (const id of replayed) changedMeanwhile.delete(id);
      rebuilding = false; awaitingRebuild = false; ready = true;
      // Changed while that transaction ran: their reads may have seen the former index.
      const late = [...changedMeanwhile];
      changedMeanwhile.clear();
      if (late.length) await transaction(tx => writeSearchTerms(tx, late));
      // The former index, dropped apart from the swap that searches wait on.
      await transaction(tx => tx.execAsync('DROP TABLE IF EXISTS search_terms_old; DROP TABLE IF EXISTS search_documents_old;'));
      build.swapMs = Date.now() - swapAt;
      build.identities = identities;
      build.replayed = replayed.length + late.length;
      return build;
    }
  } finally { rebuilding = false; }
}

/** One rebuild attempt into the `_next` tables; null when a pass left the index stale meanwhile (`stale`). */
async function stageAndWriteIndex(db: DB, transaction: Transaction, pause: () => Promise<void>, stale: () => boolean, build: SearchIndexBuild) {
  let at = Date.now();
  await transaction(tx => tx.execAsync(`DROP TABLE IF EXISTS ${STAGED}; DROP TABLE IF EXISTS ${NEXT_TERMS}; DROP TABLE IF EXISTS ${NEXT_DOCUMENTS};
    CREATE TABLE ${STAGED}(bucket TEXT NOT NULL, seq INTEGER NOT NULL, term TEXT NOT NULL, search_key TEXT NOT NULL, canonical_id TEXT NOT NULL, PRIMARY KEY(bucket, seq)) WITHOUT ROWID;
    CREATE TABLE ${NEXT_TERMS}(term TEXT NOT NULL, search_key TEXT NOT NULL, canonical_id TEXT NOT NULL, PRIMARY KEY(term, search_key, canonical_id)) WITHOUT ROWID;
    CREATE TABLE ${NEXT_DOCUMENTS}(canonical_id TEXT PRIMARY KEY, search_key TEXT NOT NULL, terms TEXT NOT NULL) WITHOUT ROWID;`));
  let indexed = 0, seq = 0, after = '';
  for (;;) {
    if (stale()) return null;
    const ids = (await db.getAllAsync<{ id: string }>('SELECT id FROM canonical_contents WHERE id>? ORDER BY id LIMIT ?', after, STAGE_BATCH)).map(row => row.id);
    if (!ids.length) break;
    await transaction(async tx => {
      for (let from = 0; from < ids.length; from += CHUNK) {
        const staged: (string | number)[][] = [], documents: [string, string, string][] = [];
        for (const row of await identityRows(tx, ids.slice(from, from + CHUNK))) {
          const terms = identityTerms(row.title, row.sources, row.categories);
          for (const term of new Set(terms)) staged.push([sortBucket(term), seq++, term, row.search_key, row.id]);
          documents.push([row.id, row.search_key, terms.join(' ')]);
        }
        await writeRows(tx, `INSERT INTO ${STAGED}(bucket,seq,term,search_key,canonical_id) VALUES`, '', staged);
        await writeRows(tx, `INSERT INTO ${NEXT_DOCUMENTS}(canonical_id,search_key,terms) VALUES`, '', documents);
      }
    });
    after = ids.at(-1)!;
    indexed += ids.length;
    await pause();
  }
  build.stagingMs += Date.now() - at;
  at = Date.now();
  // Read in key order without sorting; consecutive buckets are grouped up to SORT_GROUP words. Identities
  // a source removal deleted since they were staged are left out (its sweep only sees the former index).
  const buckets = await db.getAllAsync<{ bucket: string; words: number }>(`SELECT bucket,COUNT(*) AS words FROM ${STAGED} GROUP BY bucket ORDER BY bucket`);
  for (let next = 0; next < buckets.length;) {
    if (stale()) return null;
    const first = buckets[next]!.bucket;
    let words = 0, last = first;
    while (next < buckets.length && (words === 0 || words + buckets[next]!.words <= SORT_GROUP)) { words += buckets[next]!.words; last = buckets[next]!.bucket; next++; }
    await transaction(tx => tx.runAsync(`INSERT OR IGNORE INTO ${NEXT_TERMS}(term,search_key,canonical_id)
      SELECT s.term,s.search_key,s.canonical_id FROM ${STAGED} s WHERE s.bucket>=? AND s.bucket<=?
        AND EXISTS(SELECT 1 FROM canonical_contents c WHERE c.id=s.canonical_id) ORDER BY s.term,s.search_key,s.canonical_id`, first, last).then(() => undefined));
    await pause();
  }
  await transaction(tx => tx.runAsync(`DELETE FROM ${NEXT_DOCUMENTS} WHERE NOT EXISTS(SELECT 1 FROM canonical_contents c WHERE c.id=${NEXT_DOCUMENTS}.canonical_id)`).then(() => undefined));
  build.writingMs += Date.now() - at;
  return indexed;
}
