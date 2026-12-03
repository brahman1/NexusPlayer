import { livePlayerTitle, liveProgrammeState } from '../services/livePlayerPresentation';
import type { EpgProgramme } from '../types/domain';

it('never displays a provider folder banner as a real channel identity', () => {
  expect(livePlayerTitle({ name: '#### Général Hd/4k ####', tvgName: null }, 'fr')).toBe('Chaîne en direct');
  expect(livePlayerTitle({ name: '#### General HD ####', tvgName: null }, 'en')).toBe('Live channel');
  expect(livePlayerTitle({ name: '#### General HD ####', tvgName: 'General' }, 'en')).toBe('Live channel');
  expect(livePlayerTitle({ name: '#### Général Hd/4k ####', tvgName: 'MTV Lebanon HD' }, 'en')).toBe('MTV Lebanon');
  expect(livePlayerTitle({ name: '### FR | beIN.SPORTS_1 FHD', tvgName: null }, 'fr')).toBe('beIN Sports 1');
});

const programme = (id: string, startsAt: string, endsAt: string): EpgProgramme => ({ id, startsAt, endsAt, title: id, description: null, playlistId: 'source', channelTvgId: 'channel' });
it('selects only an actually current programme and changes at the exact boundary', () => {
  const rows = [programme('next', '2026-10-16T11:00:00Z', '2026-10-16T12:00:00Z'), programme('current', '2026-10-16T10:00:00Z', '2026-10-16T11:00:00Z')];
  const state = liveProgrammeState(rows, Date.parse('2026-10-16T10:30:00Z'));
  expect(state.current?.id).toBe('current'); expect(state.next?.id).toBe('next'); expect(state.progress).toBe(0.5);
  expect(liveProgrammeState(rows, Date.parse('2026-10-16T11:00:00Z')).current?.id).toBe('next');
});
it('does not invent an EPG during a gap or for malformed dates', () => {
  const rows = [programme('invalid', 'invalid', 'invalid'), programme('past', '2026-10-16T09:00:00Z', '2026-10-16T10:00:00Z')];
  expect(liveProgrammeState(rows, Date.parse('2026-10-16T10:30:00Z'))).toEqual({ current: null, next: null, progress: 0 });
});
