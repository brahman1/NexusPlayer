import { useSyncExternalStore } from 'react';
import { createKeyValueStore, type KeyValueStore } from '../platform/keyValue';
import { setImportListener, type ImportMarkKind } from './perfMarkers';

/**
 * The steps of the last import or refresh and how long each took, shown on the Sources screen so the
 * viewer can read them on any device (a TV has no logcat). Taken from the `perf:import` marks: durations
 * and counts only, never a name or an address.
 */
export type ImportTimingStep = { name: string; ms: number; at: number };
export type ImportTimings = { kind: ImportMarkKind; startedAt: number; steps: ImportTimingStep[] };

const KEY = 'last';
// The guide, the classification and the search index end minutes after the catalog: they belong to the
// import. A pass an hour later (the next start) does not.
const KEPT_MS = 60 * 60 * 1000;
const MAX_STEPS = 40;

let store: KeyValueStore | null = null;
let current: ImportTimings | null | undefined;
const listeners = new Set<() => void>();
const storage = () => (store ??= createKeyValueStore('nexusplayer.import-timings'));

function isTimings(value: unknown): value is ImportTimings {
  const timings = value as ImportTimings | null;
  return Boolean(timings && typeof timings.startedAt === 'number' && typeof timings.kind === 'string' && Array.isArray(timings.steps));
}

function read(): ImportTimings | null {
  if (current === undefined) {
    try {
      const stored: unknown = JSON.parse(storage().getString(KEY) ?? 'null');
      current = isTimings(stored) ? stored : null;
    } catch {
      current = null;
    }
  }
  return current;
}

function write(next: ImportTimings) {
  current = next;
  try { storage().set(KEY, JSON.stringify(next)); } catch { /* Shown for this session only. */ }
  listeners.forEach((listener) => listener());
}

/** Called once at startup: from then on, every import keeps its steps. */
export function installImportTimings() {
  setImportListener({
    begin(kind, startedAt) {
      write({ kind, startedAt, steps: [] });
    },
    step(name, ms) {
      const timings = read();
      if (!timings || name.startsWith('removal')) return;
      // A second pass with nothing left to do (the classification run again at the end) is not a step.
      if (ms < 1_000 && timings.steps.some((step) => step.name === name)) return;
      const at = Date.now() - timings.startedAt;
      if (at > KEPT_MS || timings.steps.length >= MAX_STEPS) return;
      write({ ...timings, steps: [...timings.steps, { name, ms, at }] });
    },
  });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function useImportTimings() {
  return useSyncExternalStore(subscribe, read, read);
}

const LABELS: Record<string, [string, string]> = {
  account: ['Connexion au compte', 'Account check'],
  'live-downloaded': ['Chaînes téléchargées', 'Channels downloaded'],
  'live-ready': ['Chaînes enregistrées', 'Channels saved'],
  'live-organized': ['Chaînes classées et cherchables', 'Channels sorted and searchable'],
  'movies-downloaded': ['Films téléchargés', 'Movies downloaded'],
  'movies-ready': ['Films enregistrés', 'Movies saved'],
  'catalog-ready': ['Séries enregistrées, catalogue prêt', 'Series saved, catalog ready'],
  'media-ready': ['Films et séries prêts', 'Movies and series ready'],
  'm3u-read': ['Liste téléchargée et lue', 'List downloaded and read'],
  'm3u-ready': ['Liste enregistrée', 'List saved'],
  guide: ['Guide TV', 'TV guide'],
  aggregation: ['Classement du catalogue', 'Catalog classification'],
  searchIndex: ['Index de recherche', 'Search index'],
  'refresh-downloaded': ['Listes téléchargées', 'Lists downloaded'],
  'refresh-episodes': ['Épisodes relus', 'Episodes read again'],
  'refresh-saved': ['Changements enregistrés', 'Changes saved'],
  'refresh-done': ['Actualisation terminée', 'Refresh done'],
};

export function importStepLabel(name: string, tx: (french: string, english: string) => string) {
  const label = LABELS[name];
  return label ? tx(label[0], label[1]) : name;
}

export function importKindLabel(kind: ImportMarkKind, tx: (french: string, english: string) => string) {
  if (kind === 'refresh') return tx('Dernière actualisation', 'Last refresh');
  if (kind === 'media') return tx('Dernier chargement des films et séries', 'Last movies and series load');
  return kind === 'm3u' ? tx('Dernier import M3U', 'Last M3U import') : tx('Dernier import Xtream', 'Last Xtream import');
}

/** Seconds with one decimal: `12.3 s`. */
export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
