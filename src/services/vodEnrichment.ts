import { AppState, type NativeEventSubscription } from 'react-native';
import { createKeyValueStore, type KeyValueStore } from '../platform/keyValue';
import { movieDetails, PUBLISH_FORCED_EVERY_MS, type MovieDetails } from '../repositories/movieDetails';
import { importActivity } from './importActivity';
import { perfMark } from './perfMarkers';
import { playbackPresence } from './playbackPresence';
import { fetchXtreamMovieDetails } from './xtreamImportService';

/**
 * Movie details (plot, genre, cast, length) read from the provider in the background: the movie list
 * has none, and two films in three had no genre. One movie every two seconds at most, first the titles
 * the viewer looks at, then the newest. It waits while a player is open, while a source is imported
 * and while the app is in the background, backs off after failures, and reads a limited number of
 * movies nobody asked for each day: a provider never sees a flood from one viewer.
 */
const GAP_MS = 2000;
/** After the start: the home screen and the first syncs go first. */
const FIRST_DELAY_MS = 20_000;
const DAILY_BACKGROUND = 1500;
const IDLE_MS = 30 * 60_000;
const WANTED_MAX = 60;
/** Movies in a row with nothing to read (no credentials on this device): the rest likely has none either. */
const NOTHING_IN_A_ROW = 20;

let store: KeyValueStore | null = null;
const storage = () => store ??= createKeyValueStore('nexusplayer.vod-enrichment');
const today = () => new Date().toISOString().slice(0, 10);
function budgetLeft() {
  if (storage().getString('day') !== today()) { storage().set('day', today()); storage().set('count', 0); }
  return DAILY_BACKGROUND - (storage().getNumber('count') ?? 0);
}
const spend = () => storage().set('count', (storage().getNumber('count') ?? 0) + 1);

let wanted: string[] = [];
let queue: string[] = [];
/** Read this session, or given up: never asked again before the next start. */
let done = new Set<string>();
/** Movies left unread (failure, nothing to read): kept out of the newest-first list. */
let skipped = new Set<string>();
/** Details read lately, for cards loaded before the catalog rows are rebuilt. */
let recent = new Map<string, MovieDetails>();
let started = false;
let startedAt = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let busy = false;
let lastRequestAt = 0;
let resumeAt = 0;
let failures = 0;
let nothing = 0;
let stats = { read: 0, failed: 0 };
let unsubscribe: (() => void)[] = [];

function schedule(delay: number) {
  if (!started) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void step(); }, Math.max(0, delay));
}

const paused = () => AppState.currentState !== 'active' || playbackPresence.active() || importActivity.get() !== null;

async function nextMovie(): Promise<{ id: string; asked: boolean } | 'later' | 'idle'> {
  for (let id = wanted.shift(); id; id = wanted.shift()) if (!done.has(id)) return { id, asked: true };
  if (Date.now() < startedAt + FIRST_DELAY_MS) return 'later';
  if (budgetLeft() <= 0 || nothing >= NOTHING_IN_A_ROW) return 'idle';
  for (let attempt = 0; attempt < 2; attempt++) {
    for (let id = queue.shift(); id; id = queue.shift()) if (!done.has(id)) return { id, asked: false };
    queue = await movieDetails.pending(20, [...skipped]);
  }
  return 'idle';
}

async function step() {
  if (!started || busy || paused()) return;
  const wait = Math.max(lastRequestAt + GAP_MS, resumeAt) - Date.now();
  if (wait > 0) { schedule(wait); return; }
  busy = true;
  let delay = 0;
  try {
    const next = await nextMovie();
    if (next === 'later') { delay = startedAt + FIRST_DELAY_MS - Date.now(); return; }
    if (next === 'idle') {
      // Nothing left to read for now: the rows show what was read, then a look again later.
      if (await movieDetails.publish(true)) perfMark('details-published', startedAt, stats, 'vod');
      nothing = 0;
      // Details still to show (rows published a moment ago): a look again once they can be.
      delay = await movieDetails.unshown() ? PUBLISH_FORCED_EVERY_MS : IDLE_MS;
      return;
    }
    done.add(next.id);
    let details: MovieDetails | null;
    try {
      details = await fetchXtreamMovieDetails(next.id);
    } catch {
      lastRequestAt = Date.now();
      skipped.add(next.id);
      stats.failed++;
      // A provider that keeps failing is left alone a while: 1, 2, 4... minutes, an hour at most.
      if (++failures >= 3) resumeAt = Date.now() + Math.min(60, 2 ** (failures - 3)) * 60_000;
      return;
    }
    // Nothing to read (already read, no credentials): no request was made.
    if (!details) { skipped.add(next.id); if (!next.asked) nothing++; return; }
    lastRequestAt = Date.now();
    failures = 0;
    nothing = 0;
    stats.read++;
    if (!next.asked) spend();
    try {
      await movieDetails.save([details]);
      recent.set(details.movieId, details);
      if (recent.size > 300) recent.delete(recent.keys().next().value!);
      if (await movieDetails.publish()) perfMark('details-published', startedAt, stats, 'vod');
    } catch {
      // The database was busy (an import, a removal): this movie is read again later.
      done.delete(next.id);
      if (next.asked) wanted.unshift(next.id);
      resumeAt = Date.now() + 30_000;
    }
  } finally {
    busy = false;
    // A title looked at meanwhile does not wait for the pause decided above.
    schedule(wanted.length ? 0 : delay);
  }
}

export const vodEnrichment = {
  start() {
    if (started) return;
    started = true;
    startedAt = Date.now();
    const wake = () => schedule(0);
    const appState: NativeEventSubscription = AppState.addEventListener('change', wake);
    unsubscribe = [() => appState.remove(), playbackPresence.subscribe(wake), importActivity.subscribe(wake)];
    schedule(0);
  },
  /** Titles the viewer looks at (the focused one first): read before any other. */
  want(ids: readonly string[]) {
    const fresh = ids.filter((id) => !done.has(id));
    if (!fresh.length) return;
    wanted = [...fresh, ...wanted.filter((id) => !fresh.includes(id))].slice(0, WANTED_MAX);
    // Running: it takes this one next. Waiting for the gap between requests: the wait stands.
    if (!busy && (!timer || Date.now() >= Math.max(lastRequestAt + GAP_MS, resumeAt))) schedule(0);
  },
  /** Details read for a movie since its card was loaded, if any. */
  known: (id: string) => recent.get(id)?.info ?? null,
  subscribe: movieDetails.subscribe,
  /** Tests only: forgets everything. */
  stop() {
    started = false;
    if (timer) clearTimeout(timer);
    timer = null;
    for (const remove of unsubscribe) remove();
    unsubscribe = [];
    wanted = []; queue = []; done = new Set(); skipped = new Set(); recent = new Map();
    busy = false; lastRequestAt = 0; resumeAt = 0; failures = 0; nothing = 0; stats = { read: 0, failed: 0 };
  },
};
