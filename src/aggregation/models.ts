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
export type Category = { id: string; fr: string; en: string; axis: 'theme' | 'genre' | 'custom' };
export type CategoryAssignment = { canonicalId: string; categoryId: string; origin: Origin; confidence: number };
export type Season = { seriesId: string; number: number | null; episodeIds: string[] };
export type Episode = { id: string; seriesId: string; season: number | null; number: number | null; endNumber: number | null; sources: ContentSource[] };
export type AggregationConfig = { version: number; high: number; medium: number;
  suffixes: string[]; languages: Record<string, string>;
  categories: (Category & { terms: string[] })[] };
