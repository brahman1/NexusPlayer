import { useCallback, useSyncExternalStore } from 'react';
import { ar } from './ar';
import { compileCatalog, lookup, type CompiledCatalog } from './catalog';

/** French and English are written in the code (`tx(fr, en)`); the other languages are catalogs keyed by the English. */
export type AppLanguage = 'fr' | 'en' | 'ar';
export const APP_LANGUAGES: readonly AppLanguage[] = ['fr', 'en', 'ar'];
/** Each language in its own name, as the language picker shows it. */
export const LANGUAGE_NAMES: Record<AppLanguage, string> = { fr: 'Français', en: 'English', ar: 'العربية' };

const catalogs: Partial<Record<AppLanguage, () => CompiledCatalog>> = { ar: once(() => compileCatalog(ar)) };
function once<T>(build: () => T) { let value: T | undefined; return () => value ??= build(); }

export const isAppLanguage = (value: unknown): value is AppLanguage => APP_LANGUAGES.includes(value as AppLanguage);
/** Written from right to left: the screens are mirrored. */
export const isRightToLeft = (language: AppLanguage) => language === 'ar';
/** French or English, for what only exists in those two (genre and country names, date words): English otherwise. */
export const baseLanguage = (language: AppLanguage): 'fr' | 'en' => language === 'fr' ? 'fr' : 'en';

let currentLanguage: AppLanguage = 'fr';
const listeners = new Set<() => void>();

export function initializeAppLanguage(language: AppLanguage) {
  currentLanguage = language;
}

export function getAppLanguage() {
  return currentLanguage;
}

export function setAppLanguage(language: AppLanguage) {
  if (language === currentLanguage) return;
  currentLanguage = language;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The text in `language`: its French or English version, else the catalog's translation, else the English. */
export function localize(language: AppLanguage, french: string, english: string) {
  if (language === 'fr') return french;
  if (language === 'en') return english;
  const catalog = catalogs[language]?.();
  return (catalog && lookup(catalog, english)) ?? english;
}

/** A `[French, English]` pair of a label table, in `language`. */
export function pickLabel(language: AppLanguage, [french, english]: readonly [string, string]) {
  return localize(language, french, english);
}

/** The locale of dates and numbers. Arabic keeps Western digits, as the times and channel numbers do. */
export function localeOf(language: AppLanguage) {
  return language === 'fr' ? 'fr-FR' : language === 'ar' ? 'ar-u-nu-latn' : 'en-GB';
}

const MIRRORED = { transform: [{ scaleX: -1 }] };
/** Arrows and chevrons point along the reading direction: they turn round in a right-to-left language (media keys do not). */
export function directionalIconStyle(name: string | undefined) {
  return name && isRightToLeft(currentLanguage) && /^(?:chevron|arrow|caret)-(?:back|forward)/.test(name) ? MIRRORED : undefined;
}

export function translate(french: string, english: string) {
  return localize(currentLanguage, french, english);
}

export function useI18n() {
  const language = useSyncExternalStore(subscribe, getAppLanguage, getAppLanguage);
  const tx = useCallback((french: string, english: string) => localize(language, french, english), [language]);
  return { language, setLanguage: setAppLanguage, tx };
}
