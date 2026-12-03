import { act, render } from '@testing-library/react-native';
import { AdaptiveVideoPlayer } from '../components/AdaptiveVideoPlayer';
import { MoviePlayerScreen } from '../screens/MoviePlayerScreen';
import { EpisodePlayerScreen } from '../screens/EpisodePlayerScreen';

let mockId = 'first';
const mockMovie = jest.fn(); const mockEpisode = jest.fn(); const mockReplace = jest.fn();
jest.mock('expo-router', () => ({ Stack: { Screen: () => null }, useLocalSearchParams: () => ({ id: mockId }), useRouter: () => ({ replace: mockReplace }) }));
jest.mock('../components/AdaptiveVideoPlayer', () => ({ AdaptiveVideoPlayer: jest.fn(() => null) }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
jest.mock('../components/NexusUI', () => ({ Panel: jest.requireActual('react-native').View, ActionButton: () => null }));
jest.mock('../repositories/DiscoveryRepository', () => ({ DiscoveryRepository: jest.fn().mockImplementation(() => ({ movieById: (...args: unknown[]) => mockMovie(...args), episodeById: (...args: unknown[]) => mockEpisode(...args), nextEpisode: async () => ({ id: 'next', name: 'Next' }) })) }));
jest.mock('../repositories/WatchProgressRepository', () => ({ WatchProgressRepository: jest.fn().mockImplementation(() => ({ get: async () => null })) }));
jest.mock('../services/xtreamImportService', () => ({ resolveXtreamMedia: async () => 'https://example.test/video.mp4' }));
jest.mock('../repositories/AggregationRepository',()=>({aggregationRepository:{canPlay:jest.fn().mockResolvedValue(true)}}));
const movie = (id: string) => ({ id, name: id, playlistId: 'source', streamUrl: 'https://example.test/video.mp4' });
const episode = (id: string) => ({ id, name: id, playlist_id: 'source', stream_url: 'https://example.test/video.mp4', series_name: 'Series', season_number: 1, episode_number: 1 });
beforeEach(() => { jest.clearAllMocks(); mockId = 'first'; });

it.each(['movie', 'episode'])('ignores a late %s load after the user has opened a different title', async (kind) => {
  let release: (value: unknown) => void = () => {};
  const loader = kind === 'movie' ? mockMovie : mockEpisode;
  const record = kind === 'movie' ? movie : episode;
  loader.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; })).mockResolvedValue(record('second'));
  const component = kind === 'movie' ? <MoviePlayerScreen /> : <EpisodePlayerScreen />;
  const screen = await render(component);
  mockId = 'second';
  await screen.rerender(kind === 'movie' ? <MoviePlayerScreen /> : <EpisodePlayerScreen />);
  expect(jest.mocked(AdaptiveVideoPlayer).mock.calls.at(-1)![0].mediaId).toBe('second');
  await act(async () => { release(record('first')); });
  expect(jest.mocked(AdaptiveVideoPlayer).mock.calls.at(-1)![0].mediaId).toBe('second');
  await screen.unmount();
});

it('does not let an old episode countdown override navigation to a different episode', async () => {
  jest.useFakeTimers();
  try {
    mockEpisode.mockResolvedValueOnce(episode('first')).mockImplementation(() => new Promise(() => {}));
    const screen = await render(<EpisodePlayerScreen />);
    await act(async () => { await jest.mocked(AdaptiveVideoPlayer).mock.calls.at(-1)![0].onEnded?.(); });
    mockId = 'other'; await screen.rerender(<EpisodePlayerScreen />);
    await act(async () => { jest.advanceTimersByTime(10_000); });
    expect(mockReplace).not.toHaveBeenCalled();
    await screen.unmount();
  } finally { jest.clearAllTimers(); jest.useRealTimers(); }
});

it('does not render credential URLs from a failed movie load', async () => {
  mockMovie.mockRejectedValue(new Error('Failure https://example.test/user/private-password/video'));
  const screen = await render(<MoviePlayerScreen />);
  expect(screen.queryByText(/private-password/)).toBeNull();
  expect(screen.getByText(/La source a renvoyé une erreur/)).toBeTruthy();
  await screen.unmount();
});
