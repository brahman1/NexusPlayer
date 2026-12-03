import { act, render } from '@testing-library/react-native';
import { NativeLiveSurface, VlcLiveSurface } from '../components/LivePlaybackSurface';
import { LibVlcPlayerView } from 'expo-libvlc-player';
import { VideoView } from 'expo-video';
import type { Channel } from '../types/domain';

const mockNative = { status: 'readyToPlay', muted: false, play: jest.fn(), pause: jest.fn() };
const mockVlcPlay = jest.fn().mockResolvedValue(undefined);
const mockVlcPause = jest.fn().mockResolvedValue(undefined);
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../storage/experience', () => ({ experience: { get: () => ({ liveLanguages: ['fr'], subtitleLanguage: 'off' }) } }));
jest.mock('expo', () => ({ useEvent: () => ({ status: mockNative.status }), useEventListener: jest.fn() }));
jest.mock('expo-video', () => ({ useVideoPlayer: () => mockNative, VideoView: jest.fn(() => null) }));
jest.mock('../hooks/usePlaybackActivity', () => ({ usePlaybackActivity: () => ({ buffering: false, onProgress: jest.fn(), onBuffering: jest.fn(), onPlaying: jest.fn() }) }));
jest.mock('expo-libvlc-player', () => ({ LibVlcPlayerView: jest.fn(function MockVlc(props) {
  jest.requireActual('react').useImperativeHandle(props.ref, () => ({ play: mockVlcPlay, pause: mockVlcPause }));
  return null;
}) }));
const channel: Channel = { id: 'one', name: 'TF1', displayName: 'TF1', playlistId: 'source', categoryId: null, streamUrl: 'https://example.test/live.m3u8', tvgId: null, tvgName: null, logoUrl: null, country: 'FR', language: 'fr', isFavorite: false, lastWatchedAt: null };
const props = () => ({ channel, paused: false, muted: false, retryAttempt: 0, onAutomaticRetry: jest.fn(), onRetry: jest.fn(), onEngineFailure: jest.fn(), onEngineReady: jest.fn(), onProblem: jest.fn() });
beforeEach(() => { jest.clearAllMocks(); });

it('requires an actual rendered frame and falls back when only audio starts', async () => {
  jest.useFakeTimers();
  try {
    const callbacks = props();
    const screen = await render(<NativeLiveSurface {...callbacks} />);
    expect(callbacks.onEngineReady).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(10_000); });
    expect(callbacks.onEngineFailure).toHaveBeenCalledTimes(1);
    await screen.unmount();
  } finally { jest.useRealTimers(); }
});

it('stops the startup watchdog after the first rendered frame', async () => {
  jest.useFakeTimers();
  try {
    const callbacks = props();
    const screen = await render(<NativeLiveSurface {...callbacks} />);
    await act(async () => { jest.mocked(VideoView).mock.calls.at(-1)![0].onFirstFrameRender?.(); });
    await act(async () => { jest.advanceTimersByTime(20_000); });
    expect(callbacks.onEngineReady).toHaveBeenCalledTimes(1);
    expect(callbacks.onEngineFailure).not.toHaveBeenCalled();
    await screen.unmount();
  } finally { jest.useRealTimers(); }
});

it('applies pause and mute to the native engine rather than only changing button labels', async () => {
  const callbacks = props();
  const screen = await render(<NativeLiveSurface {...callbacks} />);
  expect(mockNative.play).toHaveBeenCalled();
  await screen.rerender(<NativeLiveSurface {...callbacks} paused muted />);
  expect(mockNative.pause).toHaveBeenCalled(); expect(mockNative.muted).toBe(true);
  expect(callbacks.onEngineFailure).not.toHaveBeenCalled();
  await screen.unmount();
});

it('applies the same controls to VLC through the actual player ref', async () => {
  const callbacks = props();
  const screen = await render(<VlcLiveSurface {...callbacks} />);
  expect(mockVlcPlay).toHaveBeenCalled();
  await screen.rerender(<VlcLiveSurface {...callbacks} paused muted />);
  expect(mockVlcPause).toHaveBeenCalled();
  expect(jest.mocked(LibVlcPlayerView).mock.calls.at(-1)![0]).toMatchObject({ mute: true, autoplay: false });
  await screen.unmount();
});
