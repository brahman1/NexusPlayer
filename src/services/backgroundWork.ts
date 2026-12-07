import { AppRegistry, Platform } from 'react-native';
import { getAppLanguage, translate } from '../i18n';
import { keepAlive } from '../platform/keepAlive';
import { catalogOrganizing } from './catalogOrganizing';
import { describeImportActivity, importActivity } from './importActivity';

/**
 * Work the app must finish even if the viewer goes to another app: an import, a refresh, the catalog's
 * classification. While any runs, Android keeps the app alive with a notification (`keepAlive`).
 * Started after a second only, so a refresh with nothing new shows no notification at all.
 */
const START_AFTER_MS = 1000;
let holds = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let shown = false;

function text() {
  const language = getAppLanguage();
  return describeImportActivity(importActivity.get(), language, translate) ?? translate('Mise à jour de votre catalogue…', 'Updating your catalog…');
}
const title = () => translate('NexusPlayer prépare votre catalogue', 'NexusPlayer is preparing your catalog');

/** Called when the last work ends: the Android task keeping timers alive ends with it. */
let idleWaiters: (() => void)[] = [];
const whenIdle = () => holds === 0 ? Promise.resolve() : new Promise<void>((resolve) => { idleWaiters.push(resolve); });
// React Native stops timers once the app is paused, unless a headless task runs: this one, started by
// `modules/nexus-keep-alive`, lasts as long as the work.
if (Platform.OS === 'android') AppRegistry?.registerHeadlessTask('NexusKeepAlive', () => whenIdle);

function show() {
  timer = null;
  if (holds > 0) shown = keepAlive.start(title(), text()) || shown;
}

/** Holds the app alive until the returned function is called (once is enough, twice is harmless). */
export function holdBackgroundWork(): () => void {
  holds++;
  if (holds === 1 && !shown && !timer) timer = setTimeout(show, START_AFTER_MS);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds--;
    if (holds > 0) return;
    if (timer) { clearTimeout(timer); timer = null; }
    if (shown) { keepAlive.stop(); shown = false; }
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiters) resolve();
  };
}

/** Runs `task` with the app held alive. */
export async function withBackgroundWork<T>(task: () => Promise<T>): Promise<T> {
  const release = holdBackgroundWork();
  try { return await task(); } finally { release(); }
}

/**
 * Holds the app while an import shows its progress or the catalog is classified, and keeps the
 * notification's line in step with the import. Called once at start-up.
 */
export function watchBackgroundWork() {
  let release: (() => void) | null = null;
  const update = () => {
    const busy = importActivity.get() !== null || catalogOrganizing.get();
    if (busy && !release) release = holdBackgroundWork();
    else if (!busy && release) { release(); release = null; }
    if (busy && shown) keepAlive.start(title(), text());
  };
  const stopImport = importActivity.subscribe(update);
  const stopOrganizing = catalogOrganizing.subscribe(update);
  update();
  return () => { stopImport(); stopOrganizing(); release?.(); };
}

export function resetBackgroundWorkForTests() {
  if (timer) clearTimeout(timer);
  holds = 0; timer = null; shown = false; idleWaiters = [];
}
