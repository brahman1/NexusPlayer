import { buildLiveCatalog, type LiveRecord, type LiveStation } from '../services/liveCatalog';
import { keptZapScope, laneLayout, tonightProgrammes, tonightWindow, zapList, zapNeighbour, zapScope } from '../services/liveSchedule';

const row = (id: string, name: string, categoryName = 'FR', extra: Partial<LiveRecord> = {}): LiveRecord => ({ id, name, playlistId: 's', sourceName: '', categoryName, tvgId: null, tvgName: null, logoUrl: null, language: null, country: null, isFavorite: false, lastWatchedAt: null, ...extra });
const byName = (stations: LiveStation[], name: string) => stations.find((station) => station.name.startsWith(name))!;

describe('tonightWindow', () => {
  it('runs from 18:00 to midnight in the afternoon', () => {
    const { from, to } = tonightWindow(new Date(2026, 9, 16, 14, 30));
    expect([from.getHours(), from.getMinutes()]).toEqual([18, 0]);
    expect(to.getTime()).toBe(new Date(2026, 9, 17, 0, 0).getTime());
  });
  it('starts now during the evening', () => {
    const now = new Date(2026, 9, 16, 19, 15);
    expect(tonightWindow(now)).toEqual({ from: now, to: new Date(2026, 9, 17, 0, 0) });
  });
  it('covers the next three hours late at night', () => {
    const now = new Date(2026, 9, 16, 22, 40);
    expect(tonightWindow(now).to.getTime() - now.getTime()).toBe(3 * 3_600_000);
  });
});

describe('tonightProgrammes', () => {
  const stations = buildLiveCatalog([row('a', 'Alpha'), row('b', 'Beta')]);
  const alpha = byName(stations, 'Alpha');
  const beta = byName(stations, 'Beta');
  const slot = (title: string, startsAt: string, endsAt: string) => ({ title, description: null, startsAt, endsAt });
  const from = new Date('2026-10-16T18:00:00Z');
  const to = new Date('2026-10-16T22:00:00Z');

  it('orders by start, keeps what is already on air and drops what ended or starts later', () => {
    const schedule = new Map([
      [alpha.id, [slot('Ended', '2026-10-16T16:00:00Z', '2026-10-16T17:30:00Z'), slot('Film', '2026-10-16T19:00:00Z', '2026-10-16T21:00:00Z'), slot('Late', '2026-10-16T22:30:00Z', '2026-10-16T23:00:00Z')]],
      [beta.id, [slot('Match', '2026-10-16T17:00:00Z', '2026-10-16T19:00:00Z')]],
    ]);
    expect(tonightProgrammes([alpha, beta], schedule, from, to).map((item) => item.slot.title)).toEqual(['Match', 'Film']);
  });
  it('breaks ties with the stations order', () => {
    const same = slot('Journal', '2026-10-16T19:00:00Z', '2026-10-16T19:30:00Z');
    const schedule = new Map([[alpha.id, [same]], [beta.id, [same]]]);
    expect(tonightProgrammes([beta, alpha], schedule, from, to).map((item) => item.station.id)).toEqual([beta.id, alpha.id]);
  });
});

describe('laneLayout', () => {
  const start = Date.parse('2026-10-16T18:00:00Z');
  const end = Date.parse('2026-10-16T21:00:00Z');
  it('places a programme by its minutes in the window', () => {
    expect(laneLayout({ startsAt: '2026-10-16T18:30:00Z', endsAt: '2026-10-16T19:30:00Z' }, start, end, 4)).toEqual({ left: 120, width: 240 });
  });
  it('clips what started before or ends after the window', () => {
    expect(laneLayout({ startsAt: '2026-10-16T17:00:00Z', endsAt: '2026-10-16T22:00:00Z' }, start, end, 2)).toEqual({ left: 0, width: 360 });
  });
});

describe('zapping', () => {
  const stations = buildLiveCatalog([
    row('1', 'Alpha', 'Sport', { isFavorite: true }), row('2', 'Beta', 'Sport'), row('3', 'Gamma', 'Info', { isFavorite: true }), row('4', 'Delta', 'Info'), row('5', 'Epsilon', ''),
  ]);
  it('goes through the favorites when watching one', () => {
    const scope = zapScope(stations, byName(stations, 'Alpha'));
    expect(scope.kind).toBe('favorites');
    expect(scope.stations.map((station) => station.name)).toEqual(stations.filter((station) => station.isFavorite).map((station) => station.name));
  });
  it('otherwise goes through the provider folder of the channel', () => {
    const scope = zapScope(stations, byName(stations, 'Delta'));
    expect(scope).toMatchObject({ kind: 'folder', folder: 'Info' });
    expect(scope.stations.map((station) => station.name).sort()).toEqual(['Delta', 'Gamma']);
  });
  it('follows the provider order of the folder, not the alphabet', () => {
    // Channels without a TNT number, which would come first: see tntNumbers.test.ts.
    const cinema = buildLiveCatalog([
      row('alpha', 'Alpha Ciné', 'FR| CINÉMA', { providerOrder: 11 }), row('zeta', 'Zeta Ciné', 'FR| CINÉMA', { providerOrder: 1 }),
      row('mu', 'Mu Ciné', 'FR| CINÉMA', { providerOrder: 2 }), row('beta', 'Beta Ciné', 'FR| CINÉMA'), row('kappa', 'Kappa Ciné', 'FR| CINÉMA', { providerOrder: 10 }),
    ]);
    expect(zapList(cinema, byName(cinema, 'Zeta')).map((station) => station.name)).toEqual(['Zeta Ciné', 'Mu Ciné', 'Kappa Ciné', 'Alpha Ciné', 'Beta Ciné']);
  });
  it('zaps through the folder of the stream playing, when a channel is in several', () => {
    const [sport, tnt, ...others] = [
      row('tf1-sport', 'TF1', 'Sport', { providerOrder: 40 }), row('tf1', 'TF1', 'FR| TNT', { providerOrder: 1 }),
      row('f2', 'France 2', 'FR| TNT', { providerOrder: 2 }), row('eq', 'L’Équipe', 'Sport', { providerOrder: 41 }),
    ].map((record) => buildLiveCatalog([record])[0]!);
    // One channel, two streams: as aggregation groups them.
    const tf1 = { ...tnt!, variants: [...sport!.variants, ...tnt!.variants] };
    const catalog = [tf1, ...others];
    expect(zapScope(catalog, tf1, 'tf1')).toMatchObject({ kind: 'folder', folder: 'FR| TNT' });
    expect(zapScope(catalog, tf1, 'tf1-sport')).toMatchObject({ kind: 'folder', folder: 'Sport' });
  });
  it('keeps the list zapping started from, even on a channel filed first in another folder', () => {
    const [tf1, f2, tfxTnt, tfxShows, gulli] = [
      row('tf1', 'TF1', 'FR| TNT', { providerOrder: 1 }), row('f2', 'France 2', 'FR| TNT', { providerOrder: 2 }),
      row('tfx-tnt', 'TFX', 'FR| TNT', { providerOrder: 11 }), row('tfx-shows', 'TFX', 'FR| Divertissement', { providerOrder: 228 }),
      row('gulli', 'Gulli', 'FR| Divertissement', { providerOrder: 229 }),
    ].map((record) => buildLiveCatalog([record])[0]!);
    // TFX's first stream is filed in « Divertissement »: its own list would be that folder's.
    const tfx = { ...tfxShows!, variants: [...tfxShows!.variants, ...tfxTnt!.variants] };
    const catalog = [tf1!, f2!, tfx, gulli!];
    expect(zapScope(catalog, tfx, 'tfx-shows').folder).toBe('FR| Divertissement');
    const start = keptZapScope(catalog, null, tf1!, 'tf1');
    expect(start.scope.stations.map((station) => station.name)).toEqual(['TF1', 'France 2', 'TFX']);
    // Zapped to TFX, then on: the list and its numbers stay those of « FR| TNT ».
    const zapped = keptZapScope(catalog, start.origin, tfx, 'tfx-shows');
    expect(zapped.origin).toBe(start.origin);
    expect(zapped.scope.stations.map((station) => station.name)).toEqual(['TF1', 'France 2', 'TFX']);
    // A channel outside it starts a new run.
    const elsewhere = keptZapScope(catalog, start.origin, gulli!, 'gulli');
    expect(elsewhere.origin).toEqual({ station: gulli!.id, channel: 'gulli' });
    expect(elsewhere.scope.folder).toBe('FR| Divertissement');
  });
  it('falls back to every channel', () => {
    expect(zapList(stations, byName(stations, 'Epsilon'))).toBe(stations);
  });
  it('wraps around at both ends and starts at the top for an unknown channel', () => {
    const list = stations.slice(0, 3);
    expect(zapNeighbour(list, list[2]!.id, 1)).toBe(list[0]);
    expect(zapNeighbour(list, list[0]!.id, -1)).toBe(list[2]);
    expect(zapNeighbour(list, list[1]!.id, 1)).toBe(list[2]);
    expect(zapNeighbour(list, 'missing', 1)).toBe(list[0]);
    expect(zapNeighbour(list.slice(0, 1), list[0]!.id, 1)).toBeNull();
  });
});
