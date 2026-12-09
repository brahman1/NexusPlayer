import { AppState } from 'react-native';
import { finishXtreamStagedImport, storedXtreamSections } from '../repositories/XtreamImportRepository';
import { SQLitePlaylistRepository } from '../repositories/SQLitePlaylistRepository';
import { getDatabase } from '../storage/database';
import { mediaPlan, type MediaChoice, type MediaPlan } from '../storage/mediaPlan';
import { translate } from '../i18n';
import { withBackgroundWork } from './backgroundWork';
import { invalidateCatalogData } from './catalogInvalidation';
import { importActivity } from './importActivity';
import { nightStartAfter } from './mediaAdvice';
import { beginImportMarks, perfMark } from './perfMarkers';
import { loadXtreamAccess, saveXtreamMediaSections, type XtreamImportProgress } from './xtreamImportService';

/** A week after « only live TV », the offer comes back once. */
export const MEDIA_REMINDER_AFTER_MS = 7 * 24 * 3600 * 1000;

const loading = new Map<string, Promise<void>>();

/** True while the films and series of this source are being loaded. */
export const isLoadingXtreamMedia = (playlistId: string) => loading.has(playlistId);

/**
 * Loads the films, then the series of an installed Xtream source, while its channels stay watchable. The
 * other screens show how far it got (`importActivity`); an app closed meanwhile goes on at the next start.
 */
export function loadXtreamMedia(playlistId: string, onProgress?: (progress: XtreamImportProgress) => void): Promise<void> {
  const running = loading.get(playlistId);
  if (running) return running;
  const run = withBackgroundWork(() => loadNow(playlistId, onProgress)).finally(() => loading.delete(playlistId));
  loading.set(playlistId, run);
  return run;
}

async function loadNow(playlistId: string, onProgress?: (progress: XtreamImportProgress) => void) {
  mediaPlan.set(playlistId, 'now');
  const { endpoint, credentials } = await loadXtreamAccess(playlistId);
  const database = await getDatabase();
  const source = await database.getFirstAsync<{ channels: number }>('SELECT channel_count AS channels FROM playlists WHERE id = ?', playlistId);
  const counts = { channels: source?.channels ?? 0, movies: 0, series: 0 };
  const report = (stage: XtreamImportProgress['stage']) => {
    const progress = { stage, playlistId, ...counts };
    importActivity.set(progress);
    onProgress?.(progress);
  };
  const startedAt = Date.now();
  beginImportMarks('media', startedAt);
  await database.runAsync(`UPDATE playlists SET sync_status = 'syncing', last_error = NULL WHERE id = ?`, playlistId);
  try {
    await saveXtreamMediaSections(playlistId, endpoint, credentials, counts, report, await storedXtreamSections(playlistId), startedAt);
    await finishXtreamStagedImport(playlistId, null);
    mediaPlan.set(playlistId, 'loaded');
    perfMark('media-ready', startedAt, { movies: counts.movies, series: counts.series });
    report('done');
  } catch (error) {
    console.warn(`import:media: ${error instanceof Error ? error.message : String(error)}`);
    // The checkpoint stays: what was saved is kept, and the next try starts after it.
    await finishXtreamStagedImport(playlistId, translate('Le chargement des films et séries a échoué. Réessayez depuis Films & Séries ou Sources.', 'Loading movies and series failed. Try again from Movies & Series or Sources.')).catch(() => undefined);
    throw error;
  } finally {
    importActivity.end();
    invalidateCatalogData();
  }
}

/** The viewer's answer to « films and series? »: `now` starts at once. */
export function chooseXtreamMedia(playlistId: string, choice: Exclude<MediaChoice, 'loaded'>) {
  mediaPlan.set(playlistId, choice);
  if (choice === 'now') void loadXtreamMedia(playlistId).catch(() => undefined);
}

/** Due now: chosen « now » and not done (the app was closed), or « tonight » once 3 a.m. has passed. */
export function isMediaDue(plan: MediaPlan | null, now = Date.now()) {
  if (!plan) return false;
  return plan.choice === 'now' || (plan.choice === 'tonight' && now >= nightStartAfter(plan.decidedAt));
}

/** The weekly reminder: « only live TV » chosen a week ago, never reminded. */
export function isMediaReminderDue(plan: MediaPlan | null, now = Date.now()) {
  return !!plan && plan.choice === 'off' && plan.remindedAt === null && now - plan.decidedAt >= MEDIA_REMINDER_AFTER_MS;
}

/** The Xtream sources whose films and series are due, one after the other (providers throttle parallel lists). */
export async function runDueMediaLoads(now = Date.now()) {
  const sources = (await new SQLitePlaylistRepository().list()).filter((source) => source.sourceKind === 'xtream' && isMediaDue(mediaPlan.get(source.id), now));
  for (const source of sources) await loadXtreamMedia(source.id).catch(() => undefined);
  return sources.length;
}

/**
 * « Tonight » without a scheduler of the system: loaded at the first start or return to the app after 3 a.m.,
 * or at 3 a.m. if the app is open then. Returns what stops the watch.
 */
export function watchDueMediaLoads() {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const arm = () => {
    if (timer) clearTimeout(timer);
    // Checked again each night; a timer longer than a day is not kept by every platform.
    timer = setTimeout(() => { void runDueMediaLoads().catch(() => undefined); arm(); }, Math.min(nightStartAfter(Date.now()) - Date.now() + 60_000, 24 * 3600 * 1000));
  };
  arm();
  const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') { void runDueMediaLoads().catch(() => undefined); arm(); } });
  return () => { if (timer) clearTimeout(timer); subscription.remove(); };
}
