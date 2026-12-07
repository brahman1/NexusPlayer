/**
 * Replay (Xtream "timeshift"): a programme already aired on a channel that the provider records
 * (`tv_archive`), for `tv_archive_duration` days. The guide offers it; the player reads it as a film.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

/** Days of replay a channel's provider entry announces, or 0. */
export function archiveDays(payload: { tv_archive?: unknown; tv_archive_duration?: unknown } | null | undefined) {
  if (!payload || String(payload.tv_archive) !== '1') return 0;
  const days = Number(payload.tv_archive_duration);
  return Number.isFinite(days) && days > 0 ? Math.min(Math.floor(days), 30) : 0;
}

/** True when a programme has ended and is still within the channel's replay window. */
export function canReplay(slot: { startsAt: string; endsAt: string }, days: number, now = Date.now()) {
  const start = Date.parse(slot.startsAt), end = Date.parse(slot.endsAt);
  return days > 0 && Number.isFinite(start) && Number.isFinite(end) && end <= now && start >= now - days * DAY_MS;
}

/** The replay marker of a programme on an Xtream channel (`xtream://live/<id>…`), or null for other sources. */
export function replayMarker(liveMarker: string, startsAt: string, endsAt: string) {
  const stream = /^xtream:\/\/live\/(\d+)/.exec(liveMarker)?.[1];
  const start = Date.parse(startsAt), end = Date.parse(endsAt);
  if (!stream || !Number.isFinite(start) || !(end > start)) return null;
  return `xtream://timeshift/${stream}/${Math.floor(start / 1000)}/${Math.ceil((end - start) / 60_000)}`;
}

/**
 * The server's offset from UTC, in minutes (quarter hours): the timeshift address carries its local time.
 * From `server_info`: `time_now` is its wall clock, `timestamp_now` the same instant in UTC.
 */
export function serverOffsetMinutes(serverInfo: unknown) {
  const info = serverInfo && typeof serverInfo === 'object' ? serverInfo as { time_now?: unknown; timestamp_now?: unknown } : {};
  const wall = Date.parse(`${String(info.time_now ?? '').trim().replace(' ', 'T')}Z`);
  const instant = Number(info.timestamp_now) * 1000;
  if (!Number.isFinite(wall) || !Number.isFinite(instant) || instant <= 0) return 0;
  const minutes = Math.round((wall - instant) / 60_000 / 15) * 15;
  return Math.abs(minutes) <= 14 * 60 ? minutes : 0;
}

/** `YYYY-MM-DD:HH-MM` in the server's local time, as timeshift addresses write a start. */
export function timeshiftStart(seconds: number, offsetMinutes: number) {
  const local = new Date(seconds * 1000 + offsetMinutes * 60_000);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${local.getUTCFullYear()}-${two(local.getUTCMonth() + 1)}-${two(local.getUTCDate())}:${two(local.getUTCHours())}-${two(local.getUTCMinutes())}`;
}
