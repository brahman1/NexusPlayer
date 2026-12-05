import type { LiveStation } from './liveCatalog';

export type ViewingPreferences = {
  liveLanguages: string[]; audioLanguages: string[]; subtitleLanguage: string;
  countries: string[]; themes: string[]; dataMode: 'auto' | 'saver' | 'best';
  learnFromHistory: boolean; completed: boolean;
};
export type ViewingSignal = { seconds: number; lastAt: number; sessions: number };
export type ViewingHistory = Record<string, ViewingSignal>;
export type RecommendationReason = 'favorite' | 'language' | 'interest' | 'habit' | 'country' | 'discovery';

// Sort keys are already lowercased, without accents and with padded numbers: a plain comparison
// orders them like localeCompare, which took 11 s for 37,000 channels on a TV (Hermes).
const ordinal = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export function rankLiveStations(stations: LiveStation[], preferences: ViewingPreferences, history: ViewingHistory = {}, less: string[] = [], now = Date.now()) {
  const suppressed = new Set(less);
  return stations.map((station) => {
    const matchingLanguage = station.variants.some((variant) => preferences.liveLanguages.includes(variant.language ?? ''));
    const matchingTheme = preferences.themes.includes(station.theme);
    const signal = preferences.learnFromHistory ? history[station.id] : undefined;
    const ageDays = signal ? Math.max(0, (now - signal.lastAt) / 86_400_000) : Infinity;
    const habit = signal && signal.seconds >= 30 ? Math.min(18, Math.log2(1 + signal.seconds / 60) * 3) * Math.pow(0.5, ageDays / 14) : 0;
    const country = preferences.countries.includes(station.country ?? '');
    // Geography alone cannot outrank an explicitly chosen language or interest.
    const score = (station.isFavorite ? 100 : 0) + (matchingLanguage ? 35 : 0) + (matchingTheme ? 25 : 0) + habit + (country ? 5 : 0) - (suppressed.has(station.id) ? 1_000 : 0);
    const reason: RecommendationReason = station.isFavorite ? 'favorite' : matchingLanguage ? 'language' : matchingTheme ? 'interest' : habit > 0 ? 'habit' : country ? 'country' : 'discovery';
    return { station, score, reason };
  }).sort((a, b) => b.score - a.score || ordinal(a.station.sortKey, b.station.sortKey) || ordinal(a.station.id, b.station.id));
}

export function recordViewing(history: ViewingHistory, id: string, seconds: number, now = Date.now()): ViewingHistory {
  if (!Number.isFinite(seconds) || seconds < 30) return history;
  const previous = history[id];
  const updated = { ...history, [id]: { seconds: (previous?.seconds ?? 0) + Math.min(seconds, 3_600), lastAt: now, sessions: (previous?.sessions ?? 0) + 1 } };
  return Object.fromEntries(Object.entries(updated).sort((a, b) => b[1].lastAt - a[1].lastAt).slice(0, 300));
}

export function recommendationLabel(reason: RecommendationReason, language: 'fr' | 'en') {
  const labels = {
    favorite: ['Dans vos favoris', 'In your favorites'], language: ['Dans vos langues', 'In your languages'],
    interest: ['Selon vos centres d’intérêt', 'Matches your interests'], habit: ['Selon vos habitudes', 'Based on your viewing'],
    country: ['Dans vos régions préférées', 'From your preferred regions'], discovery: ['À découvrir', 'Discover'],
  };
  return labels[reason][language === 'fr' ? 0 : 1]!;
}

export function localGreeting(language: 'fr' | 'en', hour = new Date().getHours()) {
  return language === 'fr' ? hour < 18 ? 'Bonjour' : 'Bonsoir' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}
