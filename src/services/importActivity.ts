import { useSyncExternalStore } from 'react';
import type { XtreamImportProgress } from './xtreamImportService';

/**
 * The import running in the background, if any: the viewer leaves the add screen as soon as live TV is
 * ready, and the other screens keep showing how far films and series have come.
 */
let current: XtreamImportProgress | null = null;
const listeners = new Set<() => void>();

export const importActivity = {
  get: () => current,
  set(progress: XtreamImportProgress | null) {
    current = progress && progress.stage !== 'done' ? progress : null;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

export function useImportActivity() {
  return useSyncExternalStore(importActivity.subscribe, importActivity.get, importActivity.get);
}

/** One line on what the background import is doing, in the viewer's words; null when nothing runs. */
export function describeImportActivity(progress: XtreamImportProgress | null, language: string, tx: (fr: string, en: string) => string) {
  if (!progress) return null;
  const count = (value: number) => value.toLocaleString(language === 'en' ? 'en-GB' : 'fr-FR');
  const channels = count(progress.channels);
  switch (progress.stage) {
    case 'connecting': return tx('Connexion à votre fournisseur…', 'Connecting to your provider…');
    case 'live': return tx('Chargement des chaînes…', 'Loading channels…');
    case 'movies': return tx(`${channels} chaînes prêtes · films en cours d’ajout…`, `${channels} channels ready · adding movies…`);
    case 'series': return tx(`${channels} chaînes et ${count(progress.movies)} films prêts · séries en cours d’ajout…`, `${channels} channels and ${count(progress.movies)} movies ready · adding series…`);
    default: return null;
  }
}
