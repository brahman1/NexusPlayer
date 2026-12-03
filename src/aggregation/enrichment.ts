import { normalizeBatch } from './normalize';
import { aggregationRules } from './rules';
import type { NormalizedContent, RawContent } from './models';
import { readResponseBytesProgressively } from '../services/progressiveText';

export type EnrichmentResult = { status: 'disabled' | 'verified' | 'unresolved' | 'temporary-error';
  externalId?: string; kind?: 'movie' | 'series'; metadata?: Record<string, unknown>; reasons: string[] };
export interface MetadataCache {
  read(key: string): Promise<EnrichmentResult | null>;
  write(key: string, value: EnrichmentResult, ttlMs: number): Promise<void>;
}
type Options = { authorized: boolean; token?: string; attributionConfigured: boolean; cache: MetadataCache;
  transport?: typeof fetch; maxRequests?: number };
const record = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const dateYear = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Number(value.slice(0, 4)) : null;

/** Opt-in, bounded TMDB adapter. No source credentials, stream URLs or raw payloads are sent. */
export class TmdbEnricher {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly inFlight = new Map<string, Promise<EnrichmentResult>>();
  requests = 0;
  constructor(private readonly options: Options) {}
  private async request(path: string, params: Record<string, string>) {
    if (this.requests >= (this.options.maxRequests ?? 40)) throw new Error('request-budget');
    if (this.active >= 2) await new Promise<void>(resolve => this.waiting.push(resolve));
    else this.active++;
    try {
      const url = new URL(`https://api.themoviedb.org/3/${path}`);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      for (let attempt = 0; attempt < 3; attempt++) {
        if (this.requests >= (this.options.maxRequests ?? 40)) throw new Error('request-budget');
        this.requests++;
        const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 8000);
        try {
          const response = await (this.options.transport ?? fetch)(url.toString(), { headers: { Authorization: `Bearer ${this.options.token}` }, signal: controller.signal });
          if ((response.status === 429 || response.status >= 500) && attempt < 2) { await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt)); continue; }
          if (!response.ok) throw new Error(`tmdb-status-${response.status}`);
          if (Number(response.headers.get('content-length') ?? 0) > 2_000_000) throw new Error('oversized-metadata');
          const bytes = await readResponseBytesProgressively(response,2_000_000);
          return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
        } finally { clearTimeout(timer); }
      }
      throw new Error('temporary-error');
    } finally { const next = this.waiting.shift(); if (next) next(); else this.active--; }
  }
  async enrich(content: NormalizedContent, language: 'fr-FR' | 'en-US'): Promise<EnrichmentResult> {
    if (!this.options.authorized || !this.options.attributionConfigured || !this.options.token) return { status: 'disabled', reasons: ['authorized-access-and-attribution-required'] };
    if (content.kind !== 'movie' && content.kind !== 'series') return { status: 'unresolved', reasons: ['unsupported-enrichment-kind'] };
    if (!content.title || /https?:|password|username|token=/i.test(content.title) || content.title.length > 300) return { status: 'unresolved', reasons: ['unsafe-title-not-transmitted'] };
    const key = JSON.stringify(['tmdb-v1', content.kind, content.tmdbHint, content.key, content.year, language]);
    const cached = await this.options.cache.read(key).catch(()=>null);
    if (cached) return cached;
    const existing = this.inFlight.get(key);
    if (existing) return existing;
    const task = this.resolve(content, language).then(async value => {
      if (value.status !== 'temporary-error') await this.options.cache.write(key, value, value.status === 'verified' ? 7 * 86400_000 : 6 * 3600_000).catch(()=>undefined);
      return value;
    }).catch((): EnrichmentResult => ({ status: 'temporary-error', reasons: ['metadata-unavailable-catalog-preserved'] }))
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, task);
    return task;
  }
  private async resolve(content: NormalizedContent, language: 'fr-FR' | 'en-US'): Promise<EnrichmentResult> {
    const type = content.kind === 'movie' ? 'movie' : 'tv';
    let id = content.tmdbHint;
    const normalizeTitle = (name: string) => normalizeBatch([{ name, legacyKind: content.kind === 'movie' ? 'movie' : 'series',
      sourceId: '', playlistId: '', legacyId: '', providerId: null, sourceKind: 'metadata', category: '', payload: {} } as RawContent], aggregationRules)[0]!.key;
    if (!id) {
      // A missing year cannot disambiguate remakes by search alone.
      if (!content.year) return { status: 'unresolved', reasons: ['release-year-required-for-search'] };
      const response = await this.request(`search/${type}`, { query: content.title, language, include_adult: 'false',
        [type === 'movie' ? 'year' : 'first_air_date_year']: String(content.year) });
      if (!record(response) || !Array.isArray(response.results)) throw new Error('invalid-metadata');
      const matches = response.results.filter(item => record(item) && dateYear(item.release_date ?? item.first_air_date) === content.year
        && [item.title, item.name, item.original_title, item.original_name].some(t => typeof t === 'string' && normalizeTitle(t) === content.key));
      if (matches.length !== 1 || !record(matches[0]) || !Number.isSafeInteger(matches[0].id)) return { status: 'unresolved', reasons: ['ambiguous-or-missing-search-match'] };
      id = String(matches[0].id);
    }
    if (!/^\d{1,10}$/.test(id)) return { status: 'unresolved', reasons: ['invalid-external-id'] };
    const response = await this.request(`${type}/${id}`, { language,
      append_to_response: type === 'movie' ? 'credits,release_dates,translations,alternative_titles' : 'credits,content_ratings,translations,alternative_titles' });
    if (!record(response) || String(response.id) !== id) throw new Error('invalid-metadata');
    const year = dateYear(response.release_date ?? response.first_air_date);
    if (content.year && year !== content.year) return { status: 'unresolved', reasons: ['conflicting-release-year'] };
    const alternative = record(response.alternative_titles) ? response.alternative_titles.titles ?? response.alternative_titles.results : [];
    const titles = [response.title, response.name, response.original_title, response.original_name,
      ...(Array.isArray(alternative) ? alternative.slice(0, 200).map(a => record(a) ? a.title : '') : [])];
    if (!titles.some(t => typeof t === 'string' && normalizeTitle(t) === content.key)) return { status: 'unresolved', reasons: ['external-id-title-conflict'] };
    const credits = record(response.credits) ? response.credits : {};
    return { status: 'verified', externalId: id, kind: content.kind === 'movie' ? 'movie' : 'series', reasons: ['tmdb-resource-and-title-and-year-verified'], metadata: {
      title: response.title ?? response.name, originalTitle: response.original_title ?? response.original_name,
      year, plot: response.overview, posterPath: response.poster_path, backdropPath: response.backdrop_path,
      genres: response.genres, durationMinutes: response.runtime ?? response.episode_run_time,
      productionCountries: response.production_countries, originalLanguage: response.original_language,
      directors: Array.isArray(credits.crew) ? credits.crew.filter(c => record(c) && c.job === 'Director').slice(0, 20) : [],
      cast: Array.isArray(credits.cast) ? credits.cast.slice(0, 30) : [], rating: response.vote_average,
      ageRatings: response.release_dates ?? response.content_ratings, translations: response.translations,
      seasons: response.seasons, adult: response.adult === true, attribution: 'TMDB', verified: true,
    } };
  }
}
