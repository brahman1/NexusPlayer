import { useSyncExternalStore } from 'react';
import type { RefreshStep, XtreamImportProgress } from './xtreamImportService';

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

/** The steps of a first connection, until the channels are ready (films and series follow behind). */
export const CONNECTION_STEPS = ['connecting', 'live', 'live-saving'] as const;

/** The step of a first connection reached by `stage`, from 0; past the last one once the channels are ready. */
export function connectionStep(stage: XtreamImportProgress['stage']) {
  const index = (CONNECTION_STEPS as readonly string[]).indexOf(stage);
  return index < 0 ? CONNECTION_STEPS.length : index;
}

/** One line on what the background import is doing, in the viewer's words; null when nothing runs. */
export function describeImportActivity(progress: XtreamImportProgress | null, language: string, tx: (fr: string, en: string) => string) {
  if (!progress) return null;
  const count = (value: number) => value.toLocaleString(language === 'en' ? 'en-GB' : 'fr-FR');
  const channels = count(progress.channels);
  switch (progress.stage) {
    case 'connecting': return tx('Connexion à votre fournisseur…', 'Connecting to your provider…');
    case 'live': return tx('Téléchargement de la liste des chaînes…', 'Downloading the channel list…');
    case 'live-saving': return tx(`Enregistrement de ${channels} chaînes…`, `Saving ${channels} channels…`);
    case 'movies': return tx(`${channels} chaînes prêtes · films en cours d’ajout…`, `${channels} channels ready · adding movies…`);
    case 'series': return tx(`${channels} chaînes et ${count(progress.movies)} films prêts · séries en cours d’ajout…`, `${channels} channels and ${count(progress.movies)} movies ready · adding series…`);
    default: return null;
  }
}

/** What the Sources screen says while a source is refreshed: « Actualisation de « X » : séries relues 12 / 40… ». */
export function refreshStepText(name: string, step: RefreshStep, tx: (fr: string, en: string) => string) {
  const what = step.stage === 'download' ? tx('téléchargement des listes', 'downloading the lists')
    : step.stage === 'episodes' ? tx(`séries relues ${step.done} / ${step.total}`, `series read again ${step.done} / ${step.total}`)
    : tx('enregistrement du catalogue', 'saving the catalog');
  return tx(`Actualisation de « ${name} » : ${what}…`, `Refreshing "${name}": ${what}…`);
}
