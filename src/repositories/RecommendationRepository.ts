import { getDatabase } from '../storage/database';
import { catalogParental } from '../storage/catalogParental';
import { getAppLanguage } from '../i18n';
import { aggregationRepository } from './AggregationRepository';
import { distinctTitles, diversify, franchisePrefix, genreRarity, inFranchise, neutralCategory, tasteProfile, topTaste, yearCloseness, type ViewingTrace } from '../services/recommendations';
import { groupSagas, SAGA_MARK_GLOBS, sagaEntry, sagaFilmCount, sagaOf, type SagaMember, type SagaPick } from '../services/sagas';

type Kind = 'movie' | 'series';
export type Trace = ViewingTrace & { kind: Kind; title: string; year: number | null; languages: string[] };
export type SuggestionOptions = { themes?: string[]; languages?: string[]; learnFromHistory?: boolean };
export type HomeSuggestions = { movies: string[]; series: string[]; because: { title: string; kind: Kind; ids: string[] } | null };

const placeholders = (values: unknown[]) => values.map(() => '?').join(',');
const valuesRows = (count: number) => Array.from({ length: count }, () => '(?,?)').join(',');
const isPlatform = (genre: string) => genre.startsWith('platform:');
// Rows of the weight table that describe what a title is (not only where it comes from).
const TOPICAL = "SUM(CASE WHEN w.id LIKE 'platform:%' THEN 0 ELSE 1 END)";

let cache: { stamp: string; value: HomeSuggestions } | null = null;
const SNAPSHOT_KEY = 'suggestions:home';
let sagaCache: { stamp: string; value: SagaPick[] } | null = null;
const SAGA_SNAPSHOT_KEY = 'suggestions:sagas';
const isSagaPick = (item: unknown): item is SagaPick => typeof item === 'object' && item !== null
  && typeof (item as SagaPick).id === 'string' && typeof (item as SagaPick).name === 'string' && typeof (item as SagaPick).films === 'number';

/**
 * Local suggestions, computed on the device from the catalog categories, favorites and the
 * viewing history (`watch_history`). Needs the aggregated catalog; returns nothing before it.
 */
export class RecommendationRepository {
  /**
   * What the suggestions depend on in the database: the catalog's ranking, the viewing history and the
   * favorites. One cheap read: the home screen asks for it on every return.
   */
  async state() {
    const db = await getDatabase();
    const state = await db.getFirstAsync<{ clock: number; watched: string | null; favorites: string }>(`SELECT (SELECT value FROM aggregation_presentation_clock WHERE id=1) AS clock,
      (SELECT MAX(watched_at)||':'||COUNT(*) FROM watch_history) AS watched,(SELECT COUNT(*)||':'||COALESCE(SUM(rowid),0) FROM canonical_user_state WHERE is_favorite=1) AS favorites`);
    return { clock: state?.clock ?? 0, watched: state?.watched ?? null, favorites: state?.favorites ?? '' };
  }

  /**
   * Everything the home screen suggests, from one read of the history. Kept (in memory and on
   * disk) until the catalog, the history, the favorites, the options or the day change.
   */
  async home(options: SuggestionOptions = {}, limit = 18): Promise<HomeSuggestions> {
    if (!await aggregationRepository.ready()) return { movies: [], series: [], because: null };
    const db = await getDatabase();
    const state = await this.state();
    // The day is part of the stamp: older viewings weigh less over time, so scores are refreshed daily.
    const stamp = JSON.stringify([state, options, limit, catalogParental.allowed(), getAppLanguage(), new Date().toISOString().slice(0, 10)]);
    if (cache?.stamp === stamp) return cache.value;
    // Also kept on disk: a cold start shows the same rows without scoring the catalog again.
    try {
      const saved = await db.getFirstAsync<{ payload: string }>('SELECT payload FROM catalog_snapshots WHERE cache_key=? AND revision=?', SNAPSHOT_KEY, stamp);
      const value = saved ? JSON.parse(saved.payload) as HomeSuggestions : null;
      if (value && Array.isArray(value.movies) && Array.isArray(value.series)) { cache = { stamp, value }; return value; }
    } catch { /* Disposable cache only. */ }
    const traces = await this.traces();
    const [movies, series, because] = await Promise.all([
      this.forYou('movie', options, limit, traces), this.forYou('series', options, limit, traces),
      options.learnFromHistory === false ? null : this.becauseYouWatched(limit, traces),
    ]);
    cache = { stamp, value: { movies, series, because } };
    await db.runAsync('INSERT INTO catalog_snapshots(cache_key,revision,payload) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET revision=excluded.revision,payload=excluded.payload', SNAPSHOT_KEY, stamp, JSON.stringify(cache.value)).catch(() => undefined);
    return cache.value;
  }

  /**
   * Sagas of the catalog, each with the film its card opens (the first one not watched yet): sagas the
   * viewer started first, then those with the most films playable in their languages, recent ones
   * ahead. Read from the titles that carry a number, then the titles of their names; kept like `home`.
   */
  async sagas(limit = 12): Promise<SagaPick[]> {
    if (!await aggregationRepository.ready()) return [];
    const db = await getDatabase();
    const state = await this.state();
    const stamp = JSON.stringify([state, limit, catalogParental.allowed(), getAppLanguage()]);
    if (sagaCache?.stamp === stamp) return sagaCache.value;
    try {
      const saved = await db.getFirstAsync<{ payload: string }>('SELECT payload FROM catalog_snapshots WHERE cache_key=? AND revision=?', SAGA_SNAPSHOT_KEY, stamp);
      const value = saved ? JSON.parse(saved.payload) as unknown : null;
      // A list of ids, saved before sagas carried their name, is worked out again.
      if (Array.isArray(value) && value.every(isSagaPick)) { sagaCache = { stamp, value }; return sagaCache.value; }
    } catch { /* Disposable cache only. */ }
    const parental = catalogParental.allowed() ? '' : ' AND c.adult=0';
    const marked = await db.getAllAsync<{ key: string }>(`SELECT DISTINCT c.search_key AS key FROM canonical_contents c WHERE c.kind='movie'${parental}
      AND (${SAGA_MARK_GLOBS.map(() => "(' '||c.search_key||' ') GLOB ?").join(' OR ')})`, ...SAGA_MARK_GLOBS);
    const ranges = [...new Set(marked.flatMap(row => { const saga = sagaOf(row.key); return saga?.marked ? saga.ranges : []; }))];
    const members = new Map<string, SagaMember>();
    for (let start = 0; start < ranges.length; start += 200) {
      const chunk = ranges.slice(start, start + 200);
      // Each name reads its own range of the title index; match replays (filed under sports) are not sagas.
      const rows = await db.getAllAsync<SagaMember>(`WITH r(lo,hi) AS (VALUES ${valuesRows(chunk.length)})
        SELECT c.id,c.search_key AS key,c.release_year AS year FROM r CROSS JOIN canonical_contents c ON c.kind='movie' AND c.search_key>=r.lo AND c.search_key<r.hi
        WHERE NOT EXISTS(SELECT 1 FROM canonical_assignments a WHERE a.canonical_id=c.id AND a.category_id='sports')${parental}`, ...chunk.flatMap(prefix => [prefix, `${prefix}￿`]));
      for (const row of rows) members.set(row.id, row);
    }
    const found = groupSagas([...members.values()]).sort((a, b) => b.films - a.films || a.prefix.localeCompare(b.prefix)).slice(0, limit * 4);
    const traces = await this.traces(), watched = new Set(traces.map(trace => trace.canonicalId)), languages = this.languages(traces);
    const ids = found.flatMap(saga => saga.members.map(member => member.id));
    const available = new Set<string>(), preferred = new Set<string>();
    for (let start = 0; start < ids.length; start += 500) {
      const chunk = ids.slice(start, start + 500);
      const rows = await db.getAllAsync<{ id: string; preferred: number }>(`SELECT canonical_id AS id,MAX(${languages.length ? `language IN(${placeholders(languages)})` : '0'}) AS preferred
        FROM aggregation_sources WHERE canonical_id IN(${placeholders(chunk)}) AND available=1 GROUP BY canonical_id`, ...languages, ...chunk);
      for (const row of rows) { available.add(row.id); if (row.preferred) preferred.add(row.id); }
    }
    const year = new Date().getFullYear();
    const ranked = found.flatMap(saga => {
      const playable = saga.members.filter(member => available.has(member.id));
      if (sagaFilmCount(playable) < 2) return [];
      const started = saga.members.some(member => watched.has(member.id)) ? 1000 : 0;
      const score = started + 2 * sagaFilmCount(playable.filter(member => preferred.has(member.id))) + sagaFilmCount(playable) + (saga.latest && saga.latest >= year - 3 ? 3 : 0);
      const entry = sagaEntry(playable, watched, preferred);
      return entry ? [{ pick: { id: entry.id, name: saga.prefix, films: sagaFilmCount(playable) }, score }] : [];
    }).sort((a, b) => b.score - a.score).slice(0, limit).map(item => item.pick);
    sagaCache = { stamp, value: ranked };
    await db.runAsync('INSERT INTO catalog_snapshots(cache_key,revision,payload) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET revision=excluded.revision,payload=excluded.payload', SAGA_SNAPSHOT_KEY, stamp, JSON.stringify(ranked)).catch(() => undefined);
    return ranked;
  }

  /** Movies and series the user watched (episodes count for their series) or saved, newest first. */
  async traces(limit = 200): Promise<Trace[]> {
    if (!await aggregationRepository.ready()) return [];
    const db = await getDatabase();
    // History and favorites are small: CROSS JOIN reads them first instead of scanning the catalog to probe them.
    const rows = await db.getAllAsync<{ id: string; kind: Kind; title: string; year: number | null; at: string | null; secs: number | null; done: number | null; plays: number | null; fav: number; languages: string | null }>(`
      WITH viewed AS (
        SELECT COALESCE(c.parent_id,c.id) AS cid,MAX(h.watched_at) AS at,SUM(h.max_position) AS secs,MAX(h.completed) AS done,SUM(h.plays) AS plays,GROUP_CONCAT(DISTINCT s.language) AS languages
        FROM watch_history h CROSS JOIN aggregation_sources s ON s.legacy_kind=h.media_kind AND s.legacy_id=h.media_id JOIN canonical_contents c ON c.id=s.canonical_id
        GROUP BY 1 ORDER BY at DESC LIMIT ?
      ), liked AS (SELECT canonical_id AS cid FROM canonical_user_state WHERE is_favorite=1)
      SELECT t.id,t.kind,t.title,t.release_year AS year,v.at,v.secs,v.done,v.plays,v.languages,CASE WHEN l.cid IS NULL THEN 0 ELSE 1 END AS fav
      FROM (SELECT cid FROM viewed UNION SELECT cid FROM liked) ids CROSS JOIN canonical_contents t ON t.id=ids.cid
      LEFT JOIN viewed v ON v.cid=t.id LEFT JOIN liked l ON l.cid=t.id
      WHERE t.kind IN('movie','series') AND ${catalogParental.allowed() ? '1=1' : 't.adult=0'}`, limit);
    const genres = await this.genresOf(rows.map(row => row.id));
    return rows.map(row => ({
      canonicalId: row.id, kind: row.kind, title: row.title, year: row.year, genres: genres.get(row.id) ?? [], favorite: row.fav === 1,
      watchedSeconds: row.secs ?? 0, completed: row.done === 1, plays: row.plays ?? 0, lastAt: row.at ? Date.parse(row.at) : null,
      languages: row.languages?.split(',').filter(Boolean) ?? [],
    })).sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
  }

  /** Visible categories of identities (user-merged categories resolved). */
  private async genresOf(ids: string[]) {
    const genres = new Map<string, string[]>();
    if (!ids.length) return genres;
    const db = await getDatabase();
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const rows = await db.getAllAsync<{ id: string; genre: string }>(`SELECT a.canonical_id AS id,COALESCE(k.merged_into,k.id) AS genre FROM canonical_assignments a
        JOIN canonical_categories k ON k.id=a.category_id WHERE a.canonical_id IN(${placeholders(chunk)}) AND k.hidden=0`, ...chunk);
      for (const row of rows) if (!neutralCategory(row.genre)) genres.set(row.id, [...new Set([...genres.get(row.id) ?? [], row.genre])]);
    }
    return genres;
  }

  /** One identity per film: drops language duplicates (same franchise and year), keeps the order. */
  private async distinct(ids: string[]) {
    if (!ids.length) return ids;
    const db = await getDatabase();
    const rows = await db.getAllAsync<{ id: string; key: string; year: number | null }>(`SELECT id,search_key AS key,release_year AS year FROM canonical_contents WHERE id IN(${placeholders(ids)})`, ...ids);
    const byId = new Map(rows.map(row => [row.id, row]));
    return distinctTitles(ids.flatMap(id => byId.has(id) ? [byId.get(id)!] : [])).map(row => row.id);
  }

  /**
   * "For you": titles of `kind` sharing the genres the user watches most (or declared), in their
   * languages first, without what they already watched or saved, varied across genres.
   */
  async forYou(kind: Kind, options: SuggestionOptions = {}, limit = 18, known?: Trace[]): Promise<string[]> {
    const traces = known ?? await this.traces();
    const learned = options.learnFromHistory === false ? traces.filter(trace => trace.favorite).map(trace => ({ ...trace, watchedSeconds: 0, completed: false, plays: 0 })) : traces;
    // Sport is live: a taste for it fills films and series with fight cards and replays (UFC, NBA).
    const taste = topTaste(tasteProfile(learned, options.themes ?? []), 11).filter(([genre]) => genre !== 'sports').slice(0, 10);
    // Platforms alone (`Netflix`) say where titles come from, not what the user likes.
    if (!taste.some(([genre]) => !isPlatform(genre))) return [];
    const languages = this.languages(options.learnFromHistory === false ? [] : traces, options.languages);
    const weight = new Map(taste);
    const db = await getDatabase();
    // Shared genres are scored over the category index; the language and breadth lookups only run
    // for the best few hundred identities.
    const rows = await db.getAllAsync<{ id: string; score: number; genres: string; language: number; breadth: number }>(`
      WITH w(id,weight) AS (VALUES ${valuesRows(taste.length)}),
      scored AS (
        SELECT a.canonical_id AS id,SUM(w.weight) AS score,GROUP_CONCAT(w.id) AS genres
        FROM w JOIN canonical_categories k ON COALESCE(k.merged_into,k.id)=w.id AND k.hidden=0 JOIN canonical_assignments a ON a.category_id=k.id
        JOIN canonical_contents c ON c.id=a.canonical_id WHERE c.kind=? AND ${catalogParental.allowed() ? '1=1' : 'c.adult=0'}
          AND NOT EXISTS(SELECT 1 FROM canonical_assignments sport WHERE sport.canonical_id=a.canonical_id AND sport.category_id='sports')
        GROUP BY a.canonical_id HAVING ${TOPICAL}>0 ORDER BY score DESC,c.release_year DESC LIMIT 1200
      )
      SELECT id,score,genres,${languages.length ? `CASE WHEN EXISTS(SELECT 1 FROM aggregation_sources s WHERE s.canonical_id=scored.id AND s.available=1 AND s.language IN(${placeholders(languages)})) THEN 2
        WHEN EXISTS(SELECT 1 FROM aggregation_sources s WHERE s.canonical_id=scored.id AND s.available=1 AND s.language IS NULL) THEN 1 ELSE 0 END` : '1'} AS language,
        (SELECT COUNT(*) FROM canonical_assignments x JOIN canonical_categories k ON k.id=x.category_id WHERE x.canonical_id=scored.id AND k.axis IN('genre','theme','custom') AND x.category_id<>'other') AS breadth
      FROM scored`, ...taste.flat(), kind, ...languages);
    const seen = new Set(traces.map(trace => trace.canonicalId));
    const candidates = rows.filter(row => !seen.has(row.id)).map(row => ({
      canonicalId: row.id, genres: row.genres.split(',').sort((a, b) => (weight.get(b) ?? 0) - (weight.get(a) ?? 0)),
      // A title listed under eight genres matches everything: its score is spread over them. An
      // untagged copy is often the original version; a copy in another language comes last.
      score: row.score / Math.sqrt(Math.max(1, row.breadth)) + row.language * 0.5,
    })).sort((a, b) => b.score - a.score);
    const ranked = diversify(candidates.slice(0, 400), limit * 4).map(candidate => candidate.canonicalId);
    return (await this.distinct(ranked)).slice(0, limit * 3);
  }

  /** Titles like one identity: same franchise first, then shared rare genres and close years. */
  async similar(canonicalId: string, limit = 18, exclude: Set<string> = new Set(), languages: string[] = [getAppLanguage()]): Promise<string[]> {
    const db = await getDatabase();
    const reference = await db.getFirstAsync<{ id: string; kind: Kind; key: string; year: number | null }>(`SELECT id,kind,search_key AS key,release_year AS year FROM canonical_contents WHERE id=? AND kind IN('movie','series')`, canonicalId);
    if (!reference) return [];
    const genres = (await this.genresOf([reference.id])).get(reference.id) ?? [];
    const scores = new Map<string, number>();
    const parental = catalogParental.allowed() ? '1=1' : 'c.adult=0';
    // Only platforms known (`Netflix`, no genre): sharing a platform is not a likeness.
    if (genres.some(genre => !isPlatform(genre))) {
      const [counts, total] = await Promise.all([
        db.getAllAsync<{ genre: string; n: number }>(`SELECT COALESCE(k.merged_into,k.id) AS genre,COUNT(*) AS n FROM canonical_categories k JOIN canonical_assignments a ON a.category_id=k.id
          WHERE COALESCE(k.merged_into,k.id) IN(${placeholders(genres)}) GROUP BY 1`, ...genres),
        db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM canonical_contents WHERE kind=?', reference.kind),
      ]);
      const rarity = genres.map(genre => [genre, genreRarity(counts.find(row => row.genre === genre)?.n ?? 1, total?.n ?? 1) * (isPlatform(genre) ? 0.5 : 1)] as const);
      const rows = await db.getAllAsync<{ id: string; score: number; year: number | null }>(`
        WITH w(id,weight) AS (VALUES ${valuesRows(rarity.length)})
        SELECT a.canonical_id AS id,SUM(w.weight) AS score,c.release_year AS year
        FROM w JOIN canonical_categories k ON COALESCE(k.merged_into,k.id)=w.id AND k.hidden=0 JOIN canonical_assignments a ON a.category_id=k.id
        JOIN canonical_contents c ON c.id=a.canonical_id WHERE c.kind=? AND c.id<>? AND ${parental}
        GROUP BY a.canonical_id HAVING ${TOPICAL}>0 ORDER BY score DESC,ABS(COALESCE(c.release_year,0)-?) LIMIT 300`, ...rarity.flat(), reference.kind, reference.id, reference.year ?? 0);
      const best = rows[0]?.score ?? 1;
      for (const row of rows) scores.set(row.id, 3 * row.score / best + yearCloseness(reference.year, row.year));
    }
    const franchise = franchisePrefix(reference.key);
    if (franchise) {
      const rows = await db.getAllAsync<{ id: string; key: string; year: number | null }>(`SELECT c.id,c.search_key AS key,c.release_year AS year FROM canonical_contents c
        WHERE c.kind=? AND c.id<>? AND (${franchise.ranges.map(() => '(c.search_key>=? AND c.search_key<?)').join(' OR ')}) AND ${parental} LIMIT 80`,
      reference.kind, reference.id, ...franchise.ranges.flatMap(prefix => [prefix, `${prefix}￿`]));
      // Franchise titles lead, older ones first when genres tie.
      for (const row of rows) if (inFranchise(row.key, franchise)) scores.set(row.id, (scores.get(row.id) ?? 0) + 10 - Math.min(1, Math.max(0, ((row.year ?? 2100) - 1900) / 200)));
    }
    const top = [...scores].filter(([id]) => !exclude.has(id)).sort((a, b) => b[1] - a[1]).slice(0, limit * 5);
    // A copy only available in other languages (`Harry Potter och...`) goes after the others.
    const reachable = new Set(top.length ? (await db.getAllAsync<{ id: string }>(`SELECT DISTINCT canonical_id AS id FROM aggregation_sources WHERE canonical_id IN(${placeholders(top)}) AND available=1
      AND (language IS NULL${languages.length ? ` OR language IN(${placeholders(languages)})` : ''})`, ...top.map(([id]) => id), ...languages)).map(row => row.id) : []);
    const ranked = top.map(([id, score]) => [id, reachable.has(id) ? score : score * 0.3] as const)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit * 4).map(([id]) => id);
    // The reference itself in another language is not a suggestion.
    return (await this.distinct([reference.id, ...ranked])).slice(1, limit * 3 + 1);
  }

  /** "Because you watched X": suggestions from the latest titles watched, first one with enough matches. */
  async becauseYouWatched(limit = 18, known?: Trace[]): Promise<HomeSuggestions['because']> {
    const traces = known ?? await this.traces();
    const seen = new Set(traces.map(trace => trace.canonicalId)), languages = this.languages(traces);
    for (const trace of traces.filter(item => item.lastAt !== null && item.watchedSeconds >= 600).slice(0, 3)) {
      const ids = await this.similar(trace.canonicalId, limit, seen, languages);
      if (ids.length >= 4) return { title: trace.title, kind: trace.kind, ids };
    }
    return null;
  }

  /** Audio languages to prefer: the app language, the chosen ones and those of the copies watched. */
  private languages(traces: Trace[], chosen: string[] = []) {
    const counts = new Map<string, number>();
    for (const trace of traces.slice(0, 50)) for (const language of trace.languages) counts.set(language, (counts.get(language) ?? 0) + 1);
    const learned = [...counts].filter(([, n]) => n >= 2).map(([language]) => language);
    return [...new Set([getAppLanguage(), ...chosen.map(language => language.toLowerCase()), ...learned])].filter(Boolean).slice(0, 8);
  }
}

export const recommendationRepository = new RecommendationRepository();
