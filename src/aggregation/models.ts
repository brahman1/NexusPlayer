export type ContentKind = 'live' | 'movie' | 'series' | 'episode' | 'unresolved';
export type Origin = 'provider' | 'name' | 'folder' | 'directory' | 'tmdb' | 'user';
export type Metadata<T> = { value: T; origin: Origin; confidence: number; verified: boolean };
export type RawContent = {
  sourceId: string; playlistId: string; legacyKind: 'channel' | 'movie' | 'series' | 'episode'; legacyId: string;
  providerId: string | null; sourceKind: string; name: string; category: string;
  url?: string; tvgId?: string | null; language?: string | null; country?: string | null;
  year?: number | null; genre?: string | null; parentId?: string | null;
  season?: number | null; episode?: number | null; duration?: number | null;
  payload: Record<string, unknown>;
};
export type NormalizedContent = {
  kind: ContentKind; title: string; key: string; original: string; year: number | null;
  season: number | null; episode: number | null; episodeEnd: number | null; seriesTitle: string | null;
  language: string | null; country: string | null; quality: string | null; edition: string;
  genres: string[]; adult: boolean; tmdbHint: string | null;
  metadata: Record<string, Metadata<unknown>>;
  // Rule names only: stored twice per content (identity and source), titles would double its size.
  trace: { rule: string }[];
};
export type CanonicalContent = NormalizedContent & { id: string; status: 'unresolved' | 'identified' | 'verified'; parentId: string | null };
export type ContentSource = { id: string; canonicalId: string; playlistId: string; providerId: string | null;
  legacyKind: RawContent['legacyKind']; legacyId: string; available: boolean; priority: number };
export type MatchDecision = { level: 'HIGH' | 'MEDIUM' | 'LOW'; score: number; apply: boolean; reasons: string[]; candidateId?: string };
export type UserOverride = { title?: string; genres?: string[]; language?: string | null;
  country?: string | null; adult?: boolean; hidden?: boolean };
export type Category = { id: string; fr: string; en: string; axis: 'theme' | 'genre' | 'custom' | 'platform' | 'system' };
export type CategoryAssignment = { canonicalId: string; categoryId: string; origin: Origin; confidence: number };
export type Season = { seriesId: string; number: number | null; episodeIds: string[] };
export type Episode = { id: string; seriesId: string; season: number | null; number: number | null; endNumber: number | null; sources: ContentSource[] };
export type AggregationConfig = { version: number; high: number; medium: number;
  /** Later years in a title belong to it (`Blade Runner 2049`). Set by the app, never read from a clock in the worker. */
  latestReleaseYear: number;
  suffixes: string[]; languages: Record<string, string>;
  /** Name prefix tags (`EN - `, `4K-DE - `, `FR| `) that give an audio language. */
  prefixLanguages: Record<string, string>;
  /** Language words recognized in folder names only (never removed from titles). */
  folderLanguages: Record<string, string>;
  /** ISO 3166 alpha-2 codes, space separated: other two-letter tags are labels, not countries. */
  countries: string;
  /** Streaming platform tags and folder words, mapped to a stable platform id. */
  platforms: Record<string, string>;
  /** Provider labels removed from name prefixes and kept as metadata (VIP, 24/7, TOP...). */
  labels: string[];
  categories: (Category & { terms: string[]; brands?: string[]; vod?: boolean })[] };
