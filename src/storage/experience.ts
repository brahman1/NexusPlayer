import { createMMKV } from 'react-native-mmkv';
import { preferences } from './preferences';
import { recordViewing, type ViewingHistory, type ViewingPreferences } from '../services/personalization';
import { invalidateCatalogData } from '../services/catalogInvalidation';

let store: ReturnType<typeof createMMKV> | null = null;
const storage = () => store ??= createMMKV({ id: 'nexusplayer.experience' });
function read<T>(key: string, fallback: T): T {
  try { return JSON.parse(storage().getString(key) ?? 'null') ?? fallback; } catch { return fallback; }
}
const strings = (value: unknown, fallback: string[] = []) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 100) : fallback;

export const experience = {
  get(): ViewingPreferences {
    const value = read<Partial<ViewingPreferences>>('choices', {});
    return {
      liveLanguages: strings(value.liveLanguages, preferences.getPreferredLanguages()),
      audioLanguages: strings(value.audioLanguages, ['original']), subtitleLanguage: typeof value.subtitleLanguage === 'string' ? value.subtitleLanguage : 'off',
      countries: preferences.getPreferredCountries(), themes: preferences.getPreferredThemes(),
      dataMode: value.dataMode === 'saver' || value.dataMode === 'best' ? value.dataMode : 'auto',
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
  lessOften(id: string) { storage().set('less', JSON.stringify([...new Set([...this.less(), id])].slice(-100))); invalidateCatalogData(); },
  clearLearning() { storage().remove('history'); storage().remove('less'); invalidateCatalogData(); },
  reset() {
    storage().remove('choices'); this.clearLearning();
    preferences.setPreferredCountries([]); preferences.setPreferredLanguages([]); preferences.setPreferredThemes([]);
    invalidateCatalogData();
  },
};
