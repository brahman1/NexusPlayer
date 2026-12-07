import { createKeyValueStore, type KeyValueStore } from '../platform/keyValue';
import { preferences } from './preferences';
import { recordViewing, type ViewingHistory, type ViewingPreferences } from '../services/personalization';
import { invalidateCatalogData } from '../services/catalogInvalidation';

let store: KeyValueStore | null = null;
const storage = () => store ??= createKeyValueStore('nexusplayer.experience');
function read<T>(key: string, fallback: T): T {
  try { return JSON.parse(storage().getString(key) ?? 'null') ?? fallback; } catch { return fallback; }
}
/** A track chosen in a series: its language when it says one, else its name. */
export type TrackChoice = { language?: string; name?: string };
export type SeriesTracks = { audio?: TrackChoice; subtitle?: TrackChoice | 'off'; at: number };
const SERIES_TRACKS = 'series-tracks';
const SERIES_TRACKS_KEPT = 200;
const RECENT_SEARCHES = 'recent-searches';
const RECENT_SEARCHES_KEPT = 8;
const strings = (value: unknown, fallback: string[] = []) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 100) : fallback;

export const experience = {
  get(): ViewingPreferences {
    const value = read<Partial<ViewingPreferences>>('choices', {});
    return {
      liveLanguages: strings(value.liveLanguages, preferences.getPreferredLanguages()),
      audioLanguages: strings(value.audioLanguages, ['original']), subtitleLanguage: typeof value.subtitleLanguage === 'string' ? value.subtitleLanguage : 'off',
      countries: preferences.getPreferredCountries(), themes: preferences.getPreferredThemes(),
      dataMode: value.dataMode === 'saver' || value.dataMode === 'best' ? value.dataMode : 'auto',
      guideOnMobileData: value.guideOnMobileData === true,
      learnFromHistory: value.learnFromHistory !== false, completed: value.completed === true,
    };
  },
  set(changes: Partial<ViewingPreferences>) {
    const next = { ...this.get(), ...changes };
    storage().set('choices', JSON.stringify(next));
    preferences.setPreferredLanguages(next.liveLanguages);
    preferences.setPreferredCountries(next.countries); preferences.setPreferredThemes(next.themes);
    invalidateCatalogData();
    return next;
  },
  history(): ViewingHistory {
    const value = read<ViewingHistory>('history', {});
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, signal]) => signal && Number.isFinite(signal.seconds) && Number.isFinite(signal.lastAt) && Number.isFinite(signal.sessions)));
  },
  record(id: string, seconds: number) {
    if (!this.get().learnFromHistory) return;
    storage().set('history', JSON.stringify(recordViewing(this.history(), id, seconds)));
  },
  less(): string[] { return strings(read<unknown>('less', [])); },
  // Read by each screen when it gains focus: no catalog reload for a preference.
  lessOften(id: string) { storage().set('less', JSON.stringify([...new Set([...this.less(), id])].slice(-100))); },
  /** The audio and subtitles last chosen in a series, for its next episodes. */
  seriesTracks(seriesId: string): SeriesTracks | null {
    const value = read<Record<string, SeriesTracks>>(SERIES_TRACKS, {})[seriesId];
    return value && typeof value === 'object' ? value : null;
  },
  rememberSeriesTrack(seriesId: string, kind: 'audio' | 'subtitle', choice: TrackChoice | 'off') {
    if (!this.get().learnFromHistory) return;
    const all = read<Record<string, SeriesTracks>>(SERIES_TRACKS, {});
    const next = { ...all, [seriesId]: { ...all[seriesId], [kind]: choice, at: Date.now() } };
    // The series watched lately: an old series forgets its choice before a recent one.
    storage().set(SERIES_TRACKS, JSON.stringify(Object.fromEntries(Object.entries(next).sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0)).slice(0, SERIES_TRACKS_KEPT))));
  },
  /** Searches that led to a result, latest first: offered again before anything is typed. */
  recentSearches(): string[] { return strings(read<unknown>(RECENT_SEARCHES, [])).slice(0, RECENT_SEARCHES_KEPT); },
  rememberSearch(query: string) {
    if (!this.get().learnFromHistory) return;
    const text = query.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (text.length < 2) return;
    const same = text.toLocaleLowerCase();
    storage().set(RECENT_SEARCHES, JSON.stringify([text, ...this.recentSearches().filter((item) => item.toLocaleLowerCase() !== same)].slice(0, RECENT_SEARCHES_KEPT)));
  },
  forgetSearches() { storage().remove(RECENT_SEARCHES); },
  clearLearning() { storage().remove('history'); storage().remove('less'); storage().remove(SERIES_TRACKS); storage().remove(RECENT_SEARCHES); invalidateCatalogData(); },
  reset() {
    storage().remove('choices'); this.clearLearning();
    preferences.setPreferredCountries([]); preferences.setPreferredLanguages([]); preferences.setPreferredThemes([]);
    invalidateCatalogData();
  },
};
