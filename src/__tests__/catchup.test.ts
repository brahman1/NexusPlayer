import { archiveDays, canReplay, replayMarker, serverOffsetMinutes, timeshiftStart } from '../services/catchup';
import { xtreamMediaUrl } from '../services/xtreamClient';

const credentials = { username: 'bench', password: 'bench-local' };

describe('replay (Xtream timeshift)', () => {
  it('reads the days of replay a channel announces', () => {
    expect(archiveDays({ tv_archive: 1, tv_archive_duration: '7' })).toBe(7);
    expect(archiveDays({ tv_archive: '1', tv_archive_duration: 3 })).toBe(3);
    expect(archiveDays({ tv_archive: 0, tv_archive_duration: 7 })).toBe(0);
    expect(archiveDays({ tv_archive: 1, tv_archive_duration: 'x' })).toBe(0);
    expect(archiveDays(null)).toBe(0);
  });

  it('offers only ended programmes inside the replay window', () => {
    const now = Date.parse('2026-12-08T20:00:00Z');
    expect(canReplay({ startsAt: '2026-12-08T18:00:00Z', endsAt: '2026-12-08T19:00:00Z' }, 3, now)).toBe(true);
    expect(canReplay({ startsAt: '2026-12-08T19:30:00Z', endsAt: '2026-12-08T20:30:00Z' }, 3, now)).toBe(false);
    expect(canReplay({ startsAt: '2026-12-04T18:00:00Z', endsAt: '2026-12-04T19:00:00Z' }, 3, now)).toBe(false);
    expect(canReplay({ startsAt: '2026-12-08T18:00:00Z', endsAt: '2026-12-08T19:00:00Z' }, 0, now)).toBe(false);
  });

  it('builds the timeshift address in the server local time', () => {
    const marker = replayMarker('xtream://live/42.ts', '2026-12-08T18:05:00Z', '2026-12-08T19:00:00Z');
    expect(marker).toBe(`xtream://timeshift/42/${Date.parse('2026-12-08T18:05:00Z') / 1000}/55`);
    expect(replayMarker('https://example.org/live.m3u8', '2026-12-08T18:05:00Z', '2026-12-08T19:00:00Z')).toBeNull();
    // A Paris server (UTC+1 in December) writes 19:05.
    expect(xtreamMediaUrl('http://127.0.0.1:8099', credentials, marker!, 60)).toBe('http://127.0.0.1:8099/timeshift/bench/bench-local/55/2026-12-08:19-05/42.ts');
    expect(timeshiftStart(Date.parse('2026-12-31T23:30:00Z') / 1000, 60)).toBe('2027-01-01:00-30');
  });

  it('reads the server offset from its clock, rounded to a quarter hour', () => {
    const instant = Date.parse('2026-12-08T18:00:00Z') / 1000;
    expect(serverOffsetMinutes({ time_now: '2026-12-08 19:00:04', timestamp_now: instant })).toBe(60);
    expect(serverOffsetMinutes({ time_now: '2026-12-08 23:30:00', timestamp_now: instant })).toBe(330);
    expect(serverOffsetMinutes({ time_now: '2026-12-08 18:00:00', timestamp_now: String(instant) })).toBe(0);
    expect(serverOffsetMinutes({})).toBe(0);
    expect(serverOffsetMinutes(null)).toBe(0);
  });
});
