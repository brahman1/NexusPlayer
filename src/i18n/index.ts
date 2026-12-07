import { useCallback, useSyncExternalStore } from 'react';
import ar from './ar';
import { compileCatalog, lookup, type Catalog, type CompiledCatalog } from './catalog';
import de from './de';
import el from './el';
import es from './es';
import italian from './it';
import nl from './nl';
import pl from './pl';
import pt from './pt';
import ro from './ro';
import sq from './sq';
import tr from './tr';

/**
 * French and English are written in the code (`tx(fr, en)`); the other languages are catalogs keyed by the
 * English (docs/LANGUAGES.md). The set follows the IPTV market: the languages of the main competing players
 * and of the countries where these players are most used.
 */
export type AppLanguage = 'fr' | 'en' | 'ar' | 'es' | 'pt' | 'de' | 'it' | 'tr' | 'nl' | 'pl' | 'ro' | 'el' | 'sq';
export const APP_LANGUAGES: readonly AppLanguage[] = ['en', 'fr', 'es', 'pt', 'de', 'it', 'tr', 'ar', 'nl', 'pl', 'ro', 'el', 'sq'];
/** Each language in its own name, as the language picker shows it. */
export const LANGUAGE_NAMES: Record<AppLanguage, string> = {
  en: 'English', fr: 'Français', es: 'Español', pt: 'Português', de: 'Deutsch', it: 'Italiano', tr: 'Türkçe', ar: 'العربية',
  nl: 'Nederlands', pl: 'Polski', ro: 'Română', el: 'Ελληνικά', sq: 'Shqip',
};
/** The locale of dates and numbers. Arabic keeps Western digits, as the times and channel numbers do. */
const LOCALES: Record<AppLanguage, string> = {
  fr: 'fr-FR', en: 'en-GB', ar: 'ar-u-nu-latn', es: 'es-ES', pt: 'pt-BR', de: 'de-DE', it: 'it-IT', tr: 'tr-TR', nl: 'nl-NL', pl: 'pl-PL',
  ro: 'ro-RO', el: 'el-GR', sq: 'sq-AL',
};

function once<T>(build: () => T) { let value: T | undefined; return () => value ??= build(); }
const sources: Partial<Record<AppLanguage, Catalog>> = { ar, es, pt, de, it: italian, tr, nl, pl, ro, el, sq };
const catalogs = Object.fromEntries(Object.entries(sources).map(([code, catalog]) => [code, once(() => compileCatalog(catalog))])) as Partial<Record<AppLanguage, () => CompiledCatalog>>;

export const isAppLanguage = (value: unknown): value is AppLanguage => APP_LANGUAGES.includes(value as AppLanguage);
/** Written from right to left: the screens are mirrored. */
export const isRightToLeft = (language: AppLanguage) => language === 'ar';

/**
 * The language of the phone or TV when the app has it, else English: what a new viewer sees before choosing.
 * `locales` lists the device's languages in order of preference (`de-AT`, `pt-BR`…).
 */
export function deviceLanguage(locales: readonly string[] = deviceLocales()): AppLanguage {
  for (const locale of locales) {
    const code = locale.toLowerCase().split(/[-_]/)[0];
    if (isAppLanguage(code)) return code;
  }
  return 'en';
}
function deviceLocales(): string[] {
  const browser = (globalThis as { navigator?: { languages?: readonly string[] } }).navigator?.languages;
  if (browser?.length) return [...browser];
  try { return [Intl.DateTimeFormat().resolvedOptions().locale]; } catch { return []; }
}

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

export function localeOf(language: AppLanguage) {
  return LOCALES[language];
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
