// Progress takes precedence over buffering events: VLC can report both together.
export class PlaybackActivity {
  private position: number | null = null;
  private advancedAt = -Infinity;
  private bufferingRequested = true;

  buffering(value: number) { this.bufferingRequested = value < 100; }
  playing(now: number) { this.advancedAt = now; this.bufferingRequested = false; }
  progress(seconds: number, now: number) {
    if (!Number.isFinite(seconds)) return false;
    const advanced = this.position !== null && seconds !== this.position;
    this.position = seconds;
    if (advanced) this.advancedAt = now;
    return advanced;
  }
  isBuffering(now: number) { return this.bufferingRequested && now - this.advancedAt > 1500; }
}

export function reachedSeekTarget(position: number, target: number) {
  return Number.isFinite(position) && Math.abs(position - target) <= 3;
}

/** The next episode is offered this many seconds before the end, as a countdown to it. */
export const NEXT_EPISODE_LEAD_SECONDS = 15;

/** Seconds left to show in the countdown, or null when it is not time yet (or the length is unknown). */
export function nextEpisodeCountdown(seconds: number, duration?: number) {
  if (!duration || duration < 120 || !Number.isFinite(seconds)) return null;
  const left = duration - seconds;
  return left > 0 && left <= NEXT_EPISODE_LEAD_SECONDS ? Math.ceil(left) : null;
}
