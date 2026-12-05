import { AppState } from 'react-native';
import { movieDetails } from '../repositories/movieDetails';
import { fetchXtreamMovieDetails } from '../services/xtreamImportService';
import { importActivity } from '../services/importActivity';
import { playbackPresence } from '../services/playbackPresence';
import { vodEnrichment } from '../services/vodEnrichment';

jest.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: Record<string, unknown>) => options.android ?? options.native ?? options.default },
  AppState: { currentState: 'active', addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
}));
const mockValues = new Map<string, unknown>();
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({
  getString: (key: string) => mockValues.get(key), getNumber: (key: string) => mockValues.get(key), set: (key: string, value: unknown) => mockValues.set(key, value),
}) }));
jest.mock('../repositories/movieDetails', () => ({ PUBLISH_FORCED_EVERY_MS: 120_000, movieDetails: { save: jest.fn(), publish: jest.fn(), pending: jest.fn(), subscribe: jest.fn(), unshown: jest.fn() } }));
jest.mock('../services/xtreamImportService', () => ({ fetchXtreamMovieDetails: jest.fn() }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

const fetched = () => jest.mocked(fetchXtreamMovieDetails).mock.calls.map(([id]) => id);
const info = { genre: 'Drame', plot: null, rating: null, year: null, backdropUrl: null, cast: null, director: null, durationSeconds: null };
let newest: string[];

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-05T20:00:00Z') });
  jest.clearAllMocks();
  mockValues.clear();
  (AppState as { currentState: string }).currentState = 'active';
  newest = ['n1', 'n2', 'n3'];
  jest.mocked(fetchXtreamMovieDetails).mockImplementation(async (id) => ({ movieId: id, info }));
  jest.mocked(movieDetails.save).mockImplementation(async (entries) => entries);
  jest.mocked(movieDetails.publish).mockResolvedValue(false);
  jest.mocked(movieDetails.unshown).mockResolvedValue(0);
  jest.mocked(movieDetails.pending).mockImplementation(async (limit, skip = []) => newest.filter((id) => !skip.includes(id)).splice(0, limit));
});
afterEach(() => { vodEnrichment.stop(); importActivity.set(null); jest.useRealTimers(); });

describe('movie details read in the background', () => {
  it('reads the titles looked at first, one request every two seconds at most', async () => {
    vodEnrichment.start();
    vodEnrichment.want(['a', 'b']);
    await jest.advanceTimersByTimeAsync(0);
    expect(fetched()).toEqual(['a']);
    // The newest look goes before the older ones.
    vodEnrichment.want(['c']);
    await jest.advanceTimersByTimeAsync(1900);
    expect(fetched()).toEqual(['a']);
    await jest.advanceTimersByTimeAsync(100);
    expect(fetched()).toEqual(['a', 'c']);
    await jest.advanceTimersByTimeAsync(2000);
    expect(fetched()).toEqual(['a', 'c', 'b']);
    expect(movieDetails.save).toHaveBeenCalledTimes(3);
    expect(vodEnrichment.known('c')).toEqual(info);
    // Nobody asked for the newest movies yet: they wait for the start to settle.
    await jest.advanceTimersByTimeAsync(10_000);
    expect(fetched()).toEqual(['a', 'c', 'b']);
  });

  it('then reads the newest movies, and shows them once nothing is left', async () => {
    vodEnrichment.start();
    await jest.advanceTimersByTimeAsync(20_000);
    expect(fetched()).toEqual(['n1']);
    await jest.advanceTimersByTimeAsync(4000);
    expect(fetched()).toEqual(['n1', 'n2', 'n3']);
    newest = [];
    jest.mocked(movieDetails.publish).mockResolvedValue(true);
    await jest.advanceTimersByTimeAsync(2000);
    expect(movieDetails.publish).toHaveBeenLastCalledWith(true);
    // A title looked at while idle does not wait for the next look at the list.
    vodEnrichment.want(['x']);
    await jest.advanceTimersByTimeAsync(0);
    expect(fetched()).toEqual(['n1', 'n2', 'n3', 'x']);
  });

  it('shows the details of titles read once idle a little later, without a rebuild for each title', async () => {
    newest = [];
    jest.mocked(movieDetails.publish).mockResolvedValue(false);
    jest.mocked(movieDetails.unshown).mockResolvedValue(1);
    vodEnrichment.start();
    await jest.advanceTimersByTimeAsync(20_000);
    const publishes = jest.mocked(movieDetails.publish).mock.calls.length;
    // Refused (published a moment ago) with details left to show: a look again two minutes later.
    await jest.advanceTimersByTimeAsync(119_000);
    expect(jest.mocked(movieDetails.publish).mock.calls.length).toBe(publishes);
    await jest.advanceTimersByTimeAsync(1000);
    expect(jest.mocked(movieDetails.publish).mock.calls.length).toBe(publishes + 1);
  });

  it('waits while a player is open, a source is imported or the app is in the background', async () => {
    vodEnrichment.start();
    const close = playbackPresence.begin();
    vodEnrichment.want(['a']);
    await jest.advanceTimersByTimeAsync(5000);
    expect(fetched()).toEqual([]);
    close();
    await jest.advanceTimersByTimeAsync(0);
    expect(fetched()).toEqual(['a']);
    importActivity.set({ stage: 'movies', channels: 1, movies: 0, series: 0 });
    vodEnrichment.want(['b']);
    await jest.advanceTimersByTimeAsync(5000);
    expect(fetched()).toEqual(['a']);
    importActivity.set(null);
    await jest.advanceTimersByTimeAsync(0);
    expect(fetched()).toEqual(['a', 'b']);
    (AppState as { currentState: string }).currentState = 'background';
    vodEnrichment.want(['c']);
    await jest.advanceTimersByTimeAsync(5000);
    expect(fetched()).toEqual(['a', 'b']);
  });

  it('leaves a failing provider alone a while, and never floods it', async () => {
    jest.mocked(fetchXtreamMovieDetails).mockRejectedValue(new Error('Network request failed'));
    vodEnrichment.start();
    vodEnrichment.want(['a', 'b', 'c', 'd']);
    await jest.advanceTimersByTimeAsync(6000);
    expect(fetched()).toEqual(['a', 'b', 'c']);
    await jest.advanceTimersByTimeAsync(50_000);
    expect(fetched()).toEqual(['a', 'b', 'c']);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(fetched()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('reads a limited number of movies nobody asked for each day', async () => {
    mockValues.set('day', '2026-12-05');
    mockValues.set('count', 1499);
    vodEnrichment.start();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(fetched()).toEqual(['n1']);
    // Titles looked at are still read.
    vodEnrichment.want(['a']);
    await jest.advanceTimersByTimeAsync(2000);
    expect(fetched()).toEqual(['n1', 'a']);
  });
});
