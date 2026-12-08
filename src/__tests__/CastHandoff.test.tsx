import { act, fireEvent, render } from '@testing-library/react-native';
import { AdaptiveVideoPlayer } from '../components/AdaptiveVideoPlayer';
import { NativeTrackedVideoPlayer } from '../components/NativeTrackedVideoPlayer';
import { TrackedVideoPlayer } from '../components/TrackedVideoPlayer';

type Status = { playerState: string; idleReason?: string; mediaInfo?: { contentUrl: string; streamDuration?: number } } | null;
const mockCast: { session: { client: Record<string, jest.Mock> } | null; status: Status; position: number | null; listeners: Set<() => void> } = { session: null, status: null, position: null, listeners: new Set() };
const mockSave = jest.fn(async () => undefined);
const mockFinish = jest.fn(async () => undefined);
const mockStop = jest.fn(async () => undefined);

function setCast(change: Partial<Pick<typeof mockCast, 'session' | 'status' | 'position'>>) {
  Object.assign(mockCast, change);
  mockCast.listeners.forEach((listener) => listener());
}

jest.mock('../platform/cast', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
  const subscribe = (listener: () => void) => { mockCast.listeners.add(listener); return () => mockCast.listeners.delete(listener); };
  const read = <T,>(pick: () => T) => () => useSyncExternalStore(subscribe, pick, pick);
  return {
    ...jest.requireActual('../platform/cast'),
    useCastSession: read(() => mockCast.session),
    useCastDeviceName: read(() => (mockCast.session ? 'Salon' : null)),
    useCastMediaStatus: read(() => mockCast.status),
    useCastStreamPosition: read(() => mockCast.position),
    stopCasting: () => mockStop(),
  };
});
jest.mock('../repositories/WatchProgressRepository', () => ({ WatchProgressRepository: jest.fn(() => ({ save: (...args: unknown[]) => mockSave(...(args as [])), finish: (...args: unknown[]) => mockFinish(...(args as [])) })) }));
jest.mock('../components/NativeTrackedVideoPlayer', () => ({ NativeTrackedVideoPlayer: jest.fn(() => null) }));
jest.mock('../components/TrackedVideoPlayer', () => ({ TrackedVideoPlayer: jest.fn(() => null) }));
jest.mock('../storage/preferences', () => ({ preferences: { getPlaybackEngine: () => null, setPlaybackEngine: jest.fn() } }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/NexusUI', () => ({ ActionButton: (props: { label: string; accessibilityLabel?: string; onPress: () => void }) => jest.requireActual('react').createElement(jest.requireActual('react-native').Pressable, { accessibilityLabel: props.accessibilityLabel ?? props.label, onPress: props.onPress }) }));

// The local player that rendered last, whichever engine plays this address.
function localRenders() { return jest.mocked(NativeTrackedVideoPlayer).mock.calls.length + jest.mocked(TrackedVideoPlayer).mock.calls.length; }
function lastLocal() {
  const engines = [jest.mocked(NativeTrackedVideoPlayer).mock, jest.mocked(TrackedVideoPlayer).mock];
  const latest = engines.filter((mock) => mock.calls.length).sort((a, b) => b.invocationCallOrder.at(-1)! - a.invocationCallOrder.at(-1)!)[0]!;
  return latest.calls.at(-1)![0];
}

function client() {
  return { getMediaStatus: jest.fn(async () => null), loadMedia: jest.fn(async () => undefined), pause: jest.fn(async () => undefined), play: jest.fn(async () => undefined), seek: jest.fn(async () => undefined) };
}

beforeEach(() => { jest.clearAllMocks(); mockCast.session = null; mockCast.status = null; mockCast.position = null; });

it('hands the movie to the TV from where it stood, keeps its position, and takes it back from where the TV stopped', async () => {
  const view = await render(<AdaptiveVideoPlayer castArtwork={{ posterUrl: 'https://img.test/poster.jpg' }} mediaId="m1" mediaKind="movie" name="Film" resumeSeconds={120} uri="http://iptv.test/movie/u/p/7.mp4" />);
  await act(async () => { lastLocal().onProgress?.(300); });

  const remote = client();
  await act(async () => { setCast({ session: { client: remote } }); });
  expect(view.getByText('En lecture sur Salon')).toBeTruthy();
  expect(remote.loadMedia).toHaveBeenCalledWith({
    autoplay: true,
    startTime: 300,
    mediaInfo: { contentUrl: 'http://iptv.test/movie/u/p/7.mp4', contentType: 'video/mp4', streamType: 'buffered', metadata: { type: 'generic', title: 'Film', images: [{ url: 'https://img.test/poster.jpg' }] } },
  });

  const mediaInfo = { contentUrl: 'http://iptv.test/movie/u/p/7.mp4', streamDuration: 5400 };
  await act(async () => { setCast({ status: { playerState: 'playing', mediaInfo }, position: 340 }); });
  expect(mockSave).toHaveBeenCalledWith('m1', 'movie', 340, 5400);
  expect(view.getByText('5:40 / 1:30:00')).toBeTruthy();
  await fireEvent.press(view.getByLabelText('Pause'));
  expect(remote.pause).toHaveBeenCalled();

  const before = localRenders();
  await act(async () => { setCast({ position: 400 }); });
  await act(async () => { setCast({ session: null, status: null, position: null }); });
  expect(localRenders()).toBeGreaterThan(before);
  expect(lastLocal().resumeSeconds).toBe(400);
});

it('leaves a TV already playing the same video alone, and says when it refuses a format', async () => {
  const remote = client();
  remote.getMediaStatus.mockResolvedValue({ playerState: 'playing', mediaInfo: { contentUrl: 'http://iptv.test/movie/u/p/8.mkv' } } as never);
  mockCast.session = { client: remote };
  const view = await render(<AdaptiveVideoPlayer mediaId="m2" mediaKind="movie" name="Autre" resumeSeconds={0} uri="http://iptv.test/movie/u/p/8.mkv" />);
  await act(async () => undefined);
  expect(remote.loadMedia).not.toHaveBeenCalled();
  await act(async () => { setCast({ status: { playerState: 'idle', idleReason: 'error', mediaInfo: { contentUrl: 'http://iptv.test/movie/u/p/8.mkv' } } }); });
  expect(view.getByText('Le téléviseur ne peut pas lire ce format de vidéo. Regardez-la sur cet appareil.')).toBeTruthy();
  await fireEvent.press(view.getByLabelText('Regarder sur cet appareil'));
  expect(mockStop).toHaveBeenCalled();
});

it('ends the episode when the TV finishes it, not on a « finished » left from before', async () => {
  const remote = client();
  const ended = jest.fn();
  const url = 'http://iptv.test/series/u/p/9.mp4';
  mockCast.session = { client: remote };
  mockCast.status = { playerState: 'idle', idleReason: 'finished', mediaInfo: { contentUrl: url, streamDuration: 1500 } };
  await render(<AdaptiveVideoPlayer mediaId="e1" mediaKind="episode" name="Épisode" onEnded={ended} resumeSeconds={0} uri={url} />);
  await act(async () => undefined);
  expect(ended).not.toHaveBeenCalled();
  await act(async () => { setCast({ status: { playerState: 'playing', mediaInfo: { contentUrl: url, streamDuration: 1500 } }, position: 1490 }); });
  await act(async () => { setCast({ status: { playerState: 'idle', idleReason: 'finished', mediaInfo: { contentUrl: url, streamDuration: 1500 } } }); });
  expect(mockFinish).toHaveBeenCalledWith('e1', 'episode', 1500);
  expect(ended).toHaveBeenCalledTimes(1);
});
