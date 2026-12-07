import { buildLiveCatalog, type LiveRecord } from '../services/liveCatalog';
import { zapScope } from '../services/liveSchedule';
import { numberChannels, tntNumber } from '../services/tntNumbers';

const row = (id: string, name: string, categoryName = 'FR| GÉNÉRALISTES', extra: Partial<LiveRecord> = {}): LiveRecord => ({ id, name, playlistId: 's', sourceName: '', categoryName, tvgId: null, tvgName: null, logoUrl: null, language: null, country: null, isFavorite: false, lastWatchedAt: null, ...extra });
const station = (name: string, country: string | null = null) => ({ name, country });

describe('TNT numbers', () => {
  it('are those of the Arcom plan since June 2025, from the exact channel name', () => {
    expect(tntNumber(station('TF1'))).toBe(1);
    expect(tntNumber(station('France 2'))).toBe(2);
    expect(tntNumber(station('France 4'))).toBe(4);
    expect(tntNumber(station('LCP'))).toBe(8);
    expect(tntNumber(station('BFM TV'))).toBe(13);
    expect(tntNumber(station('franceinfo'))).toBe(16);
    expect(tntNumber(station('TF1 Series Films'))).toBe(20);
    expect(tntNumber(station('L’Équipe'))).toBe(21);
    expect(tntNumber(station('Chérie 25'))).toBe(25);
    expect(tntNumber(station('Cherie 25'))).toBe(25);
    expect(tntNumber(station("L'Equipe 21"))).toBe(21);
    expect(tntNumber(station('NT1'))).toBe(11);
  });
  it('are never guessed: a regional edition, a +1 or a channel of another country has none', () => {
    expect(tntNumber(station('France 3 Alpes'))).toBeNull();
    expect(tntNumber(station('TF1+1'))).toBeNull();
    expect(tntNumber(station('Arte', 'DE'))).toBeNull();
    expect(tntNumber(station('Arte', 'FR'))).toBe(7);
  });
});

describe('the numbers of a zapping list', () => {
  it('number a French list like a TV: TNT channels first, the others from 26', () => {
    const stations = buildLiveCatalog([
      row('a', 'Action'), row('m6', 'FR| M6 HD'), row('tf1', 'FR| TF1 FHD'), row('b', 'Bein Sports 1'), row('f2', 'France 2 HD'), row('tf1b', 'TF1 HD', 'FR| AUTRES'),
    ]);
    const scope = zapScope(stations, stations.find((item) => item.name === 'TF1')!);
    expect(scope.tnt).toBe(true);
    expect(scope.stations.map((item, index) => `${scope.numbers[index]} ${item.name}`)).toEqual(['1 TF1', '2 France 2', '6 M6', '26 Action', '27 beIN Sports 1']);
  });
  it('keep places in the list without enough TNT channels', () => {
    const stations = buildLiveCatalog([row('tf1', 'TF1'), row('x', 'Xtra'), row('a', 'Alpha')]);
    const numbered = numberChannels(stations);
    expect(numbered.tnt).toBe(false);
    expect(numbered.numbers).toEqual([1, 2, 3]);
    expect(numbered.stations).toBe(stations);
  });
  it('give a TNT number once, a second TF1 going with the others', () => {
    const [tf1, again, f2, f3] = [row('tf1', 'TF1'), row('tf1-2', 'TF1', 'FR| SPORT'), row('f2', 'France 2'), row('f3', 'France 3')].map((record) => buildLiveCatalog([record])[0]!);
    const numbered = numberChannels([again!, f3!, tf1!, f2!]);
    expect(numbered.stations.map((item) => item.id)).toEqual([again!.id, f2!.id, f3!.id, tf1!.id]);
    expect(numbered.numbers).toEqual([1, 2, 3, 26]);
  });
});
