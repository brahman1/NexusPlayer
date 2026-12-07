import { getDatabase } from '../storage/database';
import { getAppLanguage, localize, translate } from '../i18n';
import { applyCategoryLabelOverride, countryCodeFromCategoryLabel, localizedCountryName, localizedLanguageName, localizeCategoryDisplayName, localizePresentationName } from '../services/channelPresentation';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
import { categorySearchTerms, classifyContentText, contentThemeLabel, contentTopicLabel, parseContentSearchIntent, type ContentThemeId, type ContentTopicId } from '../services/contentTaxonomy';
import { aggregationRepository,legacyCatalogVisibility,subscribeOverviewRebuilt,type CatalogSort } from './AggregationRepository';
import { preferences } from '../storage/preferences';
import { perfMark } from '../services/perfMarkers';
import { aggregationRules } from '../aggregation/rules';

export type CatalogKind = 'movie' | 'series';
export type CatalogCard = { id: string; canonicalId?: string; sourceCount?: number; available?: number; identificationStatus?: string; name: string; posterUrl: string | null; backdropUrl: string | null; year: number | null; plot: string | null; genre: string | null; rating: number | null };
export type CatalogGroup = { id: string; name: string; count: number; categoryIds: string[]; preview: CatalogCard[]; preferred?: boolean; themeId?: ContentThemeId; topicId?: ContentTopicId | null; countryCode?: string | null };
export type CatalogFacet = { id: string; name: string; count: number; categoryIds: string[] };
export type CatalogFilter = { query?: string; categoryId?: string; categoryIds?: string[]; favorites?: boolean; recent?: boolean; year?: number; country?: string; language?: string; quality?: string; sourceId?: string; unclassified?: boolean; hidden?:boolean; availability?: 'available' | 'unavailable' | 'all'; sort?: CatalogSort; addedSince?: string; minRating?: number; minYear?: number };
export type { CatalogSort };
function localizedCard(card: CatalogCard): CatalogCard {
  return { ...card,name:localizePresentationName(card.name,getAppLanguage()), genre: card.genre?.split(',').flatMap(id => { const category = aggregationRules.categories.find(c => c.id === id);
    // Platforms are collections, not genres; system categories never reach cards, nor does "unclassified".
    if (category?.axis === 'platform' || category?.axis === 'system' || id === 'other') return [];
    return [category ? localize(getAppLanguage(), category.fr, category.en) : id]; }).join(', ') || null };
}
export type CatalogPage = { items: CatalogCard[]; total: number };
export type CatalogOverview = { total: number; groups: CatalogGroup[]; collections: CatalogGroup[]; platforms?: CatalogGroup[]; recent: CatalogCard[]; themes?: CatalogFacet[]; countries?: CatalogFacet[];
  /** Added by the provider in the last `days` days; the best rated; the latest in the viewer's language. */
  added?: { days: number; items: CatalogCard[] }; topRated?: CatalogCard[]; inLanguage?: { language: string; items: CatalogCard[] } | null };
export type CatalogPresentationOptions = { categoryLabelOverrides?: Record<string, string>; preferredCountries?: string[]; preferredThemes?: string[]; showRawCategories?: boolean };

export function buildEditorialCollections(groups: CatalogGroup[]) {
  const collections = new Map<string, CatalogGroup>();
  for (const group of groups) {
    const key = group.topicId ? `topic:${group.topicId}` : group.themeId && group.themeId !== 'other' ? `theme:${group.themeId}` : 'other';
    const name = group.topicId ? contentTopicLabel(group.topicId, getAppLanguage()) : group.themeId && group.themeId !== 'other' ? contentThemeLabel(group.themeId, getAppLanguage()) : translate('À explorer', 'More to explore');
    const existing = collections.get(key) ?? { id: `editorial:${key}`, name, count: 0, categoryIds: [], preview: [], preferred: false, themeId: group.themeId, topicId: group.topicId };
    existing.count += group.count;
    existing.preferred = Boolean(existing.preferred || group.preferred);
    existing.categoryIds.push(...group.categoryIds.filter((id) => !existing.categoryIds.includes(id)));
    for (const card of group.preview) if (!existing.preview.some((item) => item.id === card.id) && existing.preview.length < 18) existing.preview.push(card);
    collections.set(key, existing);
  }
  return [...collections.values()].sort((left, right) => Number(right.preferred) - Number(left.preferred) || right.count - left.count || left.name.localeCompare(right.name));
}

export function catalogWhere(filter: CatalogFilter) {
  const clauses: string[] = [];
  const params: string[] = [];
  const intent = parseContentSearchIntent(filter.query?.trim() ?? '');
  if (intent.text) {
    clauses.push("(m.name LIKE ? ESCAPE '\\' OR m.display_name LIKE ? ESCAPE '\\')");
    const term = `%${intent.text.replace(/[\\%_]/g, '\\$&')}%`;
    params.push(term, term);
  }
  const intentTerms = categorySearchTerms(intent.theme, intent.topic);
  if (intent.country) intentTerms.push(localizedCountryName(intent.country, 'fr').toUpperCase(), localizedCountryName(intent.country, 'en').toUpperCase());
  if (intent.language) intentTerms.push(localizedLanguageName(intent.language, 'fr').toUpperCase(), localizedLanguageName(intent.language, 'en').toUpperCase());
  if (intentTerms.length) {
    clauses.push(`(m.category_id IN (SELECT id FROM categories WHERE ${intentTerms.map(() => `(UPPER(name) LIKE ? OR UPPER(display_name) LIKE ?)`).join(' OR ')}) OR ${intentTerms.map(() => `UPPER(COALESCE(m.genre, '')) LIKE ?`).join(' OR ')})`);
    intentTerms.forEach((term) => params.push(`%${term}%`, `%${term}%`));
    intentTerms.forEach((term) => params.push(`%${term}%`));
  }
  if (intent.quality) {
    const checks = intent.quality === '4k' ? `(UPPER(m.name) LIKE '%4K%' OR UPPER(m.name) LIKE '%UHD%' OR UPPER(m.name) LIKE '%2160%')`
      : intent.quality === 'fhd' ? `(UPPER(m.name) LIKE '%FHD%' OR UPPER(m.name) LIKE '%1080%')`
        : intent.quality === 'hd' ? `((UPPER(m.name) LIKE '%HD%' AND UPPER(m.name) NOT LIKE '%FHD%' AND UPPER(m.name) NOT LIKE '%UHD%') OR UPPER(m.name) LIKE '%720%')`
          : `(UPPER(m.name) LIKE '% SD%' OR UPPER(m.name) LIKE 'SD %' OR UPPER(m.name) LIKE '%480%')`;
    clauses.push(checks);
  }
  if (filter.categoryId) { clauses.push('m.category_id = ?'); params.push(filter.categoryId); }
  if (filter.categoryIds?.length) {
    clauses.push(`m.category_id IN (${filter.categoryIds.map(() => '?').join(', ')})`);
    params.push(...filter.categoryIds);
  }
  if (filter.favorites) clauses.push('m.is_favorite = 1');
  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

export class CatalogRepository {
  async revision() {
    const db = await getDatabase();
    return JSON.stringify(await db.getAllAsync('SELECT p.id, p.name, r.value AS catalog_version, a.value AS canonical_version FROM playlists p CROSS JOIN vod_catalog_revision r CROSS JOIN aggregation_presentation_clock a ORDER BY p.id'));
  }

  async page(kind: CatalogKind, filter: CatalogFilter = {}, offset = 0, limit = 48): Promise<CatalogPage> {
    if (await aggregationRepository.ready()) {
      const startedAt = Date.now();
      const page = await aggregationRepository.catalogPage(kind, filter, offset, limit);
      perfMark('page', startedAt, { items: page.items.length, offset, sorted: filter.sort ? 1 : 0 }, 'vod');
      return { ...page, items: page.items.map(localizedCard) };
    }
    const db = await getDatabase();
    const table = kind === 'movie' ? 'movies' : 'series';
    const rawFilter = catalogWhere(filter);
    const sql=`${rawFilter.sql||'WHERE 1=1'} AND ${legacyCatalogVisibility('m',kind)}`,params=rawFilter.params;
    const order = filter.sort === 'rating' ? 'm.rating IS NULL, m.rating DESC, m.sort_name COLLATE NOCASE' : filter.sort === 'added' ? 'm.added_at IS NULL, m.added_at DESC, m.rowid DESC' : filter.recent || filter.sort === 'recent' ? (kind === 'movie' ? 'm.release_year DESC, COALESCE(m.added_at, \'\') DESC, m.rowid DESC' : 'COALESCE(m.added_at, \'\') DESC, m.rowid DESC') : 'm.sort_name COLLATE NOCASE, m.id';
    const [items, count] = await Promise.all([
      db.getAllAsync<CatalogCard>(`SELECT m.id, COALESCE(NULLIF(m.display_name, ''), m.name) AS name, m.poster_url AS posterUrl, m.backdrop_url AS backdropUrl, m.release_year AS year, m.plot, m.genre, m.rating FROM ${table} m ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, limit, offset),
      db.getFirstAsync<{ total: number }>(`SELECT COUNT(*) AS total FROM ${table} m ${sql}`, ...params),
    ]);
    return { items: items.map((item) => ({ ...item, name: localizePresentationName(item.name, getAppLanguage()) })), total: count?.total ?? 0 };
  }

  async overview(kind: CatalogKind, options: CatalogPresentationOptions = {}): Promise<CatalogOverview> {
    if (await aggregationRepository.ready()) {
      // The viewer's first language, else the app's: "In French" is the row an IPTV viewer looks for first.
      const overview = await aggregationRepository.catalogOverview(kind, getAppLanguage(), preferences.getPreferredLanguages()[0] ?? getAppLanguage());
      return { ...overview, recent: overview.recent.map(localizedCard), added: overview.added && { ...overview.added, items: overview.added.items.map(localizedCard) },
        topRated: overview.topRated?.map(localizedCard), inLanguage: overview.inLanguage && { ...overview.inLanguage, items: overview.inLanguage.items.map(localizedCard) }, groups: overview.groups.map(g => ({ ...g, preview: g.preview.map(localizedCard) })), collections: overview.collections.map(g => ({ ...g, preview: g.preview.map(localizedCard) })) }; }
    const db = await getDatabase();
    const metadataRevision = await this.revision();
    const revision = `3:${metadataRevision}:${getAppLanguage()}:${JSON.stringify(options)}`;
    const key = `overview:${kind}:${getAppLanguage()}`;
    try {
      const row = await db.getFirstAsync<{ payload: string }>('SELECT payload FROM catalog_snapshots WHERE cache_key = ? AND revision = ?', key, revision);
      if (row?.payload) {
        const parsed = JSON.parse(row.payload) as CatalogOverview;
        if (Array.isArray(parsed.groups) && Array.isArray(parsed.collections) && Array.isArray(parsed.recent) && Number.isFinite(parsed.total)) return parsed;
      }
    } catch { /* Rebuild disposable metadata, not user data. */ }
    const value = await this.buildOverview(kind, options);
    if (await this.revision() === metadataRevision) {
      try { await db.runAsync('INSERT INTO catalog_snapshots(cache_key, revision, payload) VALUES (?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET revision = excluded.revision, payload = excluded.payload', key, revision, JSON.stringify(value)); } catch { /* Best-effort cache. */ }
    }
    return value;
  }

  async buildOverview(kind: CatalogKind, options: CatalogPresentationOptions = {}): Promise<CatalogOverview> {
    const db = await getDatabase();
    const table = kind === 'movie' ? 'movies' : 'series';
    const categoryLabel = options.showRawCategories ? 'c.name' : `COALESCE(NULLIF(c.display_name, ''), c.name)`;
    const [groupRows, previewRows, recent] = await Promise.all([
      db.getAllAsync<{ id: string; name: string; count: number; categoryIdsCsv: string }>(`SELECT MIN(c.id) AS id, ${categoryLabel} AS name, COUNT(m.id) AS count, GROUP_CONCAT(DISTINCT c.id) AS categoryIdsCsv FROM categories c JOIN ${table} m ON m.category_id = c.id WHERE c.kind = ? AND ${legacyCatalogVisibility('m',kind)} GROUP BY ${categoryLabel} ORDER BY MIN(c.sort_name) COLLATE NOCASE, name COLLATE NOCASE`, kind),
      db.getAllAsync<CatalogCard & { categoryName: string }>(`WITH ranked AS (
        SELECT m.id, ${categoryLabel} AS categoryName, COALESCE(NULLIF(m.display_name, ''), m.name) AS name,
               m.poster_url AS posterUrl, m.backdrop_url AS backdropUrl, m.release_year AS year, m.plot, m.genre, m.rating,
               ROW_NUMBER() OVER (PARTITION BY ${categoryLabel} ORDER BY m.sort_name COLLATE NOCASE, m.id) AS categoryRank
        FROM ${table} m JOIN categories c ON c.id = m.category_id WHERE ${legacyCatalogVisibility('m',kind)}
      ) SELECT id, categoryName, name, posterUrl, backdropUrl, year, plot, genre, rating FROM ranked WHERE categoryRank <= 12 ORDER BY categoryName, categoryRank`),
      this.page(kind, { recent: true }, 0, 18),
    ]);
    const previews = new Map<string, CatalogCard[]>();
    for (const { categoryName, ...item } of previewRows) {
      const group = previews.get(categoryName) ?? [];
      group.push({ ...item, name: localizePresentationName(item.name, getAppLanguage()) });
      previews.set(categoryName, group);
    }
    const preferredCountries = options.preferredCountries ?? [];
    const preferredThemes = options.preferredThemes ?? [];
    const overrides = options.categoryLabelOverrides ?? {};
    const groups = groupRows.map(({ categoryIdsCsv, ...group }) => {
      const classified = classifyContentText(group.name);
      const themeId = classified.theme;
      const countryCode = countryCodeFromCategoryLabel(group.name);
      return { ...group, name: applyCategoryLabelOverride(options.showRawCategories ? group.name : localizeCategoryDisplayName(group.name, getAppLanguage()), overrides), countryCode, themeId, topicId: classified.topic, categoryIds: categoryIdsCsv.split(',').filter(Boolean), preview: previews.get(group.name) ?? [], preferred: Boolean((countryCode && preferredCountries.includes(countryCode)) || preferredThemes.includes(themeId)) };
    }).sort((left, right) => Number(right.preferred) - Number(left.preferred));
    const makeFacets = (selector: (group: CatalogGroup) => { id: string; name: string } | null) => {
      const values = new Map<string, CatalogFacet>();
      groups.forEach((group) => {
        const selected = selector(group);
        if (!selected) return;
        const current = values.get(selected.id) ?? { ...selected, count: 0, categoryIds: [] };
        current.count += group.count;
        current.categoryIds.push(...group.categoryIds.filter((id) => !current.categoryIds.includes(id)));
        values.set(selected.id, current);
      });
      return [...values.values()].sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
    };
    const themes = makeFacets((group) => group.topicId ? { id: group.topicId, name: contentTopicLabel(group.topicId, getAppLanguage()) } : group.themeId && group.themeId !== 'other' ? { id: group.themeId, name: contentThemeLabel(group.themeId, getAppLanguage()) } : null);
    const countries = makeFacets((group) => group.countryCode ? { id: group.countryCode, name: localizedCountryName(group.countryCode, getAppLanguage()) } : null);
    return { total: recent.total, groups, collections: buildEditorialCollections(groups), recent: recent.items, themes, countries };
  }
}

// Stale-while-revalidate cache. Resolved values survive tab unmounts and can be
// painted synchronously while the inexpensive revision check runs.
const overviews = new Map<CatalogKind, { resolved?: CatalogOverview; revision: string; value: Promise<CatalogOverview> }>();

export function staleOverview(kind: CatalogKind) {
  return overviews.get(kind)?.resolved ?? null;
}

export function cachedOverview(repository: CatalogRepository, kind: CatalogKind, revision: string, options: CatalogPresentationOptions = {}) {
  const entry = overviews.get(kind);
  if (entry?.revision === revision) return entry.value;
  const value = repository.overview(kind, options);
  const next = { resolved: entry?.resolved, revision, value };
  overviews.set(kind, next);
  void value.then(
    (resolved) => {
      if (overviews.get(kind) === next) next.resolved = resolved;
    },
    () => {
      if (overviews.get(kind) === next) overviews.delete(kind);
    },
  );
  return value;
}

export function clearCatalogOverviewCache() {
  overviews.clear();
}

subscribeCatalogInvalidation(clearCatalogOverviewCache);
// Rows rebuilt after an older snapshot was shown: the next read takes the new ones.
subscribeOverviewRebuilt(clearCatalogOverviewCache);
export { subscribeOverviewRebuilt };
