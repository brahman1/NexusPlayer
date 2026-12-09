import { localeOf, type AppLanguage } from '../i18n';
import { useSyncExternalStore } from 'react';
import { catalogOrganizing } from './catalogOrganizing';
import type { RefreshStep, XtreamImportProgress } from './xtreamImportService';

/** An import's progress, then `organizing` while the films and series it brought are being classified. */
export type ImportActivity = Omit<XtreamImportProgress, 'stage'> & { stage: XtreamImportProgress['stage'] | 'organizing' };

/**
 * The import running in the background, if any: the viewer leaves the add screen as soon as live TV is
 * ready, and the other screens keep showing how far films and series have come, until they are classified.
 */
let current: ImportActivity | null = null;
let stopWatching: (() => void) | null = null;
const listeners = new Set<() => void>();

function publish(next: ImportActivity | null) {
  stopWatching?.(); stopWatching = null;
  current = next;
  if (next?.stage === 'organizing') {
    // The classification ends after the import: the line goes with it, not before.
    stopWatching = catalogOrganizing.subscribe(() => { if (!catalogOrganizing.get()) publish(null); });
  }
  for (const listener of [...listeners]) listener();
}

/** Once live TV is in, an import that ends leaves its films and series to classify. */
const settled = (last: ImportActivity | null): ImportActivity | null =>
  last && (last.stage === 'movies' || last.stage === 'series' || last.stage === 'done' || last.stage === 'organizing') && catalogOrganizing.get() ? { ...last, stage: 'organizing' } : null;

export const importActivity = {
  get: () => current,
  set(progress: XtreamImportProgress | null) {
    if (progress === null) publish(null);
    else publish(progress.stage === 'done' ? settled(progress) : progress);
  },
  /** The import is over, done or failed: what it brought may still be classified. */
  end() { publish(settled(current)); },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

export function useImportActivity() {
  return useSyncExternalStore(importActivity.subscribe, importActivity.get, importActivity.get);
}

/** The steps of a first connection, until the channels are classified and searchable (the guide follows behind). */
export const CONNECTION_STEPS = ['connecting', 'live', 'live-saving', 'live-organizing'] as const;

/** The step of a first connection reached by `stage`, from 0; past the last one once the channels are ready. */
export function connectionStep(stage: XtreamImportProgress['stage']) {
  const index = (CONNECTION_STEPS as readonly string[]).indexOf(stage);
  return index < 0 ? CONNECTION_STEPS.length : index;
}

/** One line on what the background import is doing, in the viewer's words; null when nothing runs. */
export function describeImportActivity(progress: ImportActivity | null, language: AppLanguage, tx: (fr: string, en: string) => string) {
  if (!progress) return null;
  const count = (value: number) => value.toLocaleString(localeOf(language));
  const channels = count(progress.channels);
  switch (progress.stage) {
    case 'connecting': return tx('Connexion à votre fournisseur…', 'Connecting to your provider…');
    case 'live': return tx('Téléchargement de la liste des chaînes…', 'Downloading the channel list…');
    case 'live-saving': return tx(`Enregistrement de ${channels} chaînes…`, `Saving ${channels} channels…`);
    case 'live-organizing': return tx(`Classement de ${channels} chaînes…`, `Sorting ${channels} channels…`);
    case 'movies': return tx(`${channels} chaînes prêtes · films en cours d’ajout…`, `${channels} channels ready · adding movies…`);
    case 'series': return tx(`${channels} chaînes et ${count(progress.movies)} films prêts · séries en cours d’ajout…`, `${channels} channels and ${count(progress.movies)} movies ready · adding series…`);
    case 'organizing': return tx('Chaînes prêtes · films et séries en cours de classement…', 'Channels ready · sorting movies and series…');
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
