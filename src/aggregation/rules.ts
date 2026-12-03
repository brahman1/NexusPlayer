import type { AggregationConfig } from './models';

// Data rather than hidden UI regexes: extend these versioned rules and their fixtures together.
export const aggregationRules: AggregationConfig = {
  version: 1, high: 95, medium: 65,
  suffixes: ['HD', 'FHD', 'UHD', '4K', '8K', 'SD', 'HEVC', 'H264', 'H265', 'H.264', 'H.265', '2160p', '1080p', '720p', '480p', 'WEB-DL', 'WEBRIP', 'BLURAY', 'REMUX', 'BACKUP', 'VIP'],
  languages: { VF: 'fr', FRENCH: 'fr', FRANCAIS: 'fr', VOSTFR: 'sub:fr', MULTI: 'multi', ENGLISH: 'en', ENG: 'en', ARABIC: 'ar', ARABE: 'ar', TURKISH: 'tr', SPANISH: 'es', GERMAN: 'de', ITALIAN: 'it' },
  categories: [
    { id: 'general', axis: 'theme', fr: 'Généralistes', en: 'General', terms: ['general', 'generaliste', 'generalistes'] },
    { id: 'news', axis: 'theme', fr: 'Informations', en: 'News', terms: ['news', 'information', 'informations', 'اخبار', 'أخبار'] },
    { id: 'sports', axis: 'theme', fr: 'Sports', en: 'Sports', terms: ['sport', 'sports', 'football', 'رياضة'] },
    { id: 'cinema', axis: 'theme', fr: 'Cinéma', en: 'Cinema', terms: ['cinema', 'cinéma', 'film', 'films', 'movie', 'movies'] },
    { id: 'entertainment', axis: 'theme', fr: 'Séries et divertissement', en: 'Series and entertainment', terms: ['entertainment', 'divertissement', 'series'] },
    { id: 'documentary', axis: 'genre', fr: 'Documentaires', en: 'Documentary', terms: ['documentary', 'documentaries', 'documentaire', 'documentaires'] },
    { id: 'kids', axis: 'theme', fr: 'Jeunesse', en: 'Kids', terms: ['kids', 'jeunesse', 'children'] },
    { id: 'music', axis: 'theme', fr: 'Musique', en: 'Music', terms: ['music', 'musique'] },
    { id: 'culture', axis: 'theme', fr: 'Culture', en: 'Culture', terms: ['culture', 'cultural'] },
    { id: 'education', axis: 'theme', fr: 'Éducation', en: 'Education', terms: ['education', 'éducation', 'educational'] },
    { id: 'religion', axis: 'theme', fr: 'Religions', en: 'Religion', terms: ['religion', 'religious', 'islam', 'christian'] },
    { id: 'local', axis: 'theme', fr: 'Régionales', en: 'Regional', terms: ['regional', 'régional', 'local'] },
    { id: 'international', axis: 'theme', fr: 'Internationales', en: 'International', terms: ['international'] },
    ...([
      ['action', 'Action', 'Action', ['action']], ['adventure', 'Aventure', 'Adventure', ['adventure', 'aventure']],
      ['comedy', 'Comédie', 'Comedy', ['comedy', 'comédie', 'comedie']], ['drama', 'Drame', 'Drama', ['drama', 'drame']],
      ['thriller', 'Thriller', 'Thriller', ['thriller']], ['horror', 'Horreur', 'Horror', ['horror', 'horreur']],
      ['scifi', 'Science-fiction', 'Science fiction', ['science fiction', 'sci fi', 'scifi']],
      ['fantasy', 'Fantastique', 'Fantasy', ['fantasy', 'fantastique']], ['romance', 'Romance', 'Romance', ['romance']],
      ['animation', 'Animation', 'Animation', ['animation']], ['family', 'Famille', 'Family', ['family', 'famille']],
      ['crime', 'Policier', 'Crime', ['crime', 'policier']], ['war', 'Guerre', 'War', ['war', 'guerre']],
      ['history', 'Historique', 'History', ['history', 'historique']],
    ] as [string, string, string, string[]][]).map(([id, fr, en, terms]) => ({ id, fr, en, terms, axis: 'genre' as const })),
    { id: 'other', axis: 'theme', fr: 'Autres / non classés', en: 'Other / unclassified', terms: [] },
  ],
};
