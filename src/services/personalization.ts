import { localize, pickLabel, type AppLanguage } from '../i18n';
import type { LiveStation } from './liveCatalog';
import { mayBeSportEvent, readSportEvent, sportTiming } from './sportEvents';
import { countrySpeaks, LAST_NATIONAL_PLACE, nationalPlace } from './nationalChannels';

export type ViewingPreferences = {
  liveLanguages: string[]; audioLanguages: string[]; subtitleLanguage: string;
  countries: string[]; themes: string[]; dataMode: 'auto' | 'saver' | 'best';
  /** On a phone, the provider's guide is downloaded on mobile data too (Wi-Fi only otherwise). */
  guideOnMobileData: boolean;
  learnFromHistory: boolean; completed: boolean;
};
export type ViewingSignal = {
  seconds: number; lastAt: number; sessions: number;
  /** Days the station was watched at each local hour (24 counts), and the last hour counted. */
  hours?: number[]; hourMark?: number;
};
export type ViewingHistory = Record<string, ViewingSignal>;
export type RecommendationReason = 'routine' | 'favorite' | 'language' | 'interest' | 'habit' | 'country' | 'discovery';

// Sort keys are already lowercased, without accents and with padded numbers: a plain comparison
// orders them like localeCompare, which took 11 s for 37,000 channels on a TV (Hermes).
const ordinal = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const HOUR_MS = 3_600_000;
// Watched on two days around this hour, within the last three weeks: a habit.
const ROUTINE_DAYS = 2;
const ROUTINE_RECENT_MS = 21 * 86_400_000;

/** Days the station was watched around this time of day: at this hour, and half those an hour before or after. */
export function daysAtThisHour(signal: ViewingSignal | undefined, now = Date.now()) {
  const hours = signal?.hours;
  if (!signal || hours?.length !== 24 || now - signal.lastAt > ROUTINE_RECENT_MS) return 0;
  const hour = new Date(now).getHours();
  return hours[hour]! + (hours[(hour + 23) % 24]! + hours[(hour + 1) % 24]!) / 2;
}

/** The stations the viewer usually watches at this time of day, when learning is on. */
export function routineStations(history: ViewingHistory, preferences: Pick<ViewingPreferences, 'learnFromHistory'>, now = Date.now()): ReadonlySet<string> {
  if (!preferences.learnFromHistory) return new Set();
  return new Set(Object.entries(history).filter(([, signal]) => daysAtThisHour(signal, now) >= ROUTINE_DAYS).map(([id]) => id));
}

// A provider's pay-per-view or event slot (`SOCCER PPV 110`, `A La Carte 1`, `EVENT 3`): a channel only while
// an event is on, often an empty screen otherwise.
const EVENT_SLOT = /\bPPV\b|\bA\s+LA\s+CARTE\b|\bEVENTS?\s*\d+\b/i;
/** True for an event slot whose name does not say an event is on now. */
function idleEventSlot(station: LiveStation, now: number) {
  const name = station.variants[0]?.name ?? station.name;
  if (!EVENT_SLOT.test(name)) return false;
  return !mayBeSportEvent(name) || sportTiming(readSportEvent(name, now), now) !== 'live';
}

/**
 * Channels of a chosen country come before those that only share its language (a Belgian viewer's RTL TVI
 * before TF1, an Algerian viewer's Ennahar before a Gulf channel); its national channels (the French TNT,
 * TF1 first; La Une, RTL TVI…) come first among them. Idle event slots fall behind the channels of their
 * theme. Ties go to the channels with a guide.
 */
export function rankLiveStations(stations: LiveStation[], preferences: ViewingPreferences, history: ViewingHistory = {}, less: string[] = [], now = Date.now()) {
  const suppressed = new Set(less);
  return stations.map((station) => {
    const matchingLanguage = station.variants.some((variant) => preferences.liveLanguages.includes(variant.language ?? ''));
    const matchingTheme = preferences.themes.includes(station.theme);
    const signal = preferences.learnFromHistory ? history[station.id] : undefined;
    const ageDays = signal ? Math.max(0, (now - signal.lastAt) / 86_400_000) : Infinity;
    const habit = signal && signal.seconds >= 30 ? Math.min(18, Math.log2(1 + signal.seconds / 60) * 3) * Math.pow(0.5, ageDays / 14) : 0;
    const nationalChannel = nationalPlace(station, preferences.countries);
    const home = preferences.countries.includes(station.country ?? '') ? station.country : nationalChannel?.country ?? null;
    // A chosen country counts more than a chosen language, as long as the channel speaks one of the chosen
    // languages, or its language is unknown and its country speaks one (Belgian and Algerian channels are
    // rarely tagged with theirs): France suggested to an Arabic-speaking viewer does not put French channels
    // before Arabic ones.
    const spoken = !preferences.liveLanguages.length || matchingLanguage
      || (home !== null && station.variants.every((variant) => !variant.language) && countrySpeaks(home, preferences.liveLanguages));
    const country = home !== null;
    // +30 for a national channel in a language of the viewer, in place of its theme (TF1 Séries Films stays with
    // TF1), and a hair more for a higher place: TF1, France 2, France 3…
    const national = nationalChannel === null || !spoken ? 0 : 30 + (LAST_NATIONAL_PLACE - nationalChannel.place) / 100;
    const guide = station.variants.some((variant) => variant.tvgId) ? 5 : 0;
    // The channel of this time of day comes before favorites: the news at 20:00, the match on Saturday night.
    const days = daysAtThisHour(signal, now);
    const routine = days >= ROUTINE_DAYS ? 120 + Math.min(20, days * 2) : 0;
    const score = routine + (station.isFavorite ? 100 : 0) + (matchingLanguage ? 35 : 0) + (matchingTheme && !national ? 25 : 0) + habit + (country ? spoken ? 40 : 5 : 0) + national + guide
      - (idleEventSlot(station, now) ? 30 : 0) - (suppressed.has(station.id) ? 1_000 : 0);
    const reason: RecommendationReason = routine ? 'routine' : station.isFavorite ? 'favorite' : country && spoken ? 'country' : matchingLanguage ? 'language' : matchingTheme ? 'interest' : habit > 0 ? 'habit' : country ? 'country' : 'discovery';
    return { station, score, reason };
  }).sort((a, b) => b.score - a.score || ordinal(a.station.sortKey, b.station.sortKey) || ordinal(a.station.id, b.station.id));
}

export function recordViewing(history: ViewingHistory, id: string, seconds: number, now = Date.now()): ViewingHistory {
  if (!Number.isFinite(seconds) || seconds < 30) return history;
  const previous = history[id];
  // The player records every 30 s: an hour counts once a day, however long it was watched.
  // Counted in local hours: in India (UTC+5:30) a UTC hour would split 20:00–21:00 in two.
  const mark = Math.floor((now - new Date(now).getTimezoneOffset() * 60_000) / HOUR_MS);
  const hours = previous?.hours?.length === 24 ? [...previous.hours] : new Array<number>(24).fill(0);
  if (previous?.hourMark !== mark) hours[new Date(now).getHours()]! += 1;
  const updated = { ...history, [id]: { seconds: (previous?.seconds ?? 0) + Math.min(seconds, 3_600), lastAt: now, sessions: (previous?.sessions ?? 0) + 1, hours, hourMark: mark } };
  return Object.fromEntries(Object.entries(updated).sort((a, b) => b[1].lastAt - a[1].lastAt).slice(0, 300));
}

export function recommendationLabel(reason: RecommendationReason, language: AppLanguage) {
  const labels: Record<RecommendationReason, [string, string]> = {
    routine: ['Souvent regardée à cette heure', 'Often watched at this time'], favorite: ['Dans vos favoris', 'In your favorites'], language: ['Dans vos langues', 'In your languages'],
    interest: ['Selon vos centres d’intérêt', 'Matches your interests'], habit: ['Selon vos habitudes', 'Based on your viewing'],
    country: ['Dans vos régions préférées', 'From your preferred regions'], discovery: ['À découvrir', 'Discover'],
  };
  return pickLabel(language, labels[reason]);
}

export function localGreeting(language: AppLanguage, hour = new Date().getHours()) {
  if (hour < 12) return localize(language, 'Bonjour', 'Good morning');
  return hour < 18 ? localize(language, 'Bonjour', 'Good afternoon') : localize(language, 'Bonsoir', 'Good evening');
}
