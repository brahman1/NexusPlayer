export const MAX_LIVE_RECONNECT_ATTEMPTS = 4;

const DELAYS_MS = [1_000, 2_000, 4_000, 8_000] as const;

export function liveReconnectDelay(attempt: number) {
  return DELAYS_MS[Math.min(Math.max(attempt, 0), DELAYS_MS.length - 1)] ?? 8_000;
}

export function isRecoverableLiveError(message?: string | null) {
  const value = message?.toLowerCase() ?? '';
  if (/\b(401|403|404)\b|unauthori[sz]ed|forbidden|not found|access denied/.test(value)) return false;
  if (/codec|decoder|format|unsupported|not supported/.test(value)) return false;
  return true;
}

/**
 * A live picture that stops moving this long while it should play is frozen: the stream is opened
 * again. A provider's stream can stall without any error (the connection stays open, a track stops,
 * the stream ends), so the player itself never reports it.
 */
export const LIVE_STALL_MS = 10_000;
/** Before that, from this long without a moving picture, the viewer sees that the live is reconnecting. */
export const LIVE_STALL_NOTICE_MS = 3_000;
/**
 * A version that freezes this many times within the window is given up for the next address, engine or
 * version of the channel. Fewer freezes reconnect the same one: a single drop is usually the provider's.
 */
export const LIVE_STALLS_BEFORE_FAILOVER = 3;
export const LIVE_STALL_WINDOW_MS = 180_000;
/**
 * Back in the app after longer than this, a live the system paused opens again at its edge: resumed,
 * it would play that far behind, or past what the provider still keeps. A shorter absence resumes it.
 */
export const LIVE_RESUME_MAX_AWAY_MS = 10_000;

/** Records a freeze of the version playing: its freezes still within the window, and whether to give it up. */
export function recordLiveStall(history: readonly number[], now: number) {
  const recent = [...history.filter((at) => now - at < LIVE_STALL_WINDOW_MS), now];
  return { history: recent, failover: recent.length >= LIVE_STALLS_BEFORE_FAILOVER };
}
