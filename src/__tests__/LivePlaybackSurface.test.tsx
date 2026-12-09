import { act, render } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { NativeLiveSurface, VlcLiveSurface } from '../components/LivePlaybackSurface';
import { LibVlcPlayerView } from 'expo-libvlc-player';
import { VideoView } from 'expo-video';
import type { Channel } from '../types/domain';

const mockNative = { status: 'readyToPlay', playing: true, muted: false, play: jest.fn(), pause: jest.fn() };
// The player's events, as the component listens to them: a test sends them by name.
const mockListeners: Record<string, (event?: unknown) => void> = {};
const mockVlcPlay = jest.fn().mockResolvedValue(undefined);
const mockVlcPause = jest.fn().mockResolvedValue(undefined);
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../storage/experience', () => ({ experience: { get: () => ({ liveLanguages: ['fr'], subtitleLanguage: 'off' }) } }));
jest.mock('expo', () => ({ useEvent: () => ({ status: mockNative.status }), useEventListener: (_player: unknown, name: string, listener: (event?: unknown) => void) => { mockListeners[name] = listener; } }));
jest.mock('expo-video', () => ({ useVideoPlayer: () => mockNative, VideoView: jest.fn(() => null) }));
// Every position reported counts as the picture moving on.
jest.mock('../hooks/usePlaybackActivity', () => ({ usePlaybackActivity: () => ({ buffering: false, onProgress: () => true, onBuffering: jest.fn(), onPlaying: jest.fn() }) }));
jest.mock('expo-libvlc-player', () => ({ LibVlcPlayerView: jest.fn(function MockVlc(props) {
  jest.requireActual('react').useImperativeHandle(props.ref, () => ({ play: mockVlcPlay, pause: mockVlcPause }));
  return null;
}) }));
const channel: Channel = { id: 'one', name: 'TF1', displayName: 'TF1', playlistId: 'source', categoryId: null, streamUrl: 'https://example.test/live.m3u8', tvgId: null, tvgName: null, logoUrl: null, country: 'FR', language: 'fr', isFavorite: false, lastWatchedAt: null };
const props = () => ({ channel, paused: false, muted: false, retryAttempt: 0, onAutomaticRetry: jest.fn(), onRetry: jest.fn(), onEngineFailure: jest.fn(), onEngineReady: jest.fn(), onProblem: jest.fn(), onStall: jest.fn(), onSystemPause: jest.fn(), onReopen: jest.fn() });
const firstFrame = async () => { await act(async () => { jest.mocked(VideoView).mock.calls.at(-1)![0].onFirstFrameRender?.(); }); };
const vlcView = () => jest.mocked(LibVlcPlayerView).mock.calls.at(-1)![0];
/** The picture moves on for `seconds`: a position every half second, as the player reports it. */
const playFor = async (seconds: number) => {
  for (let tick = 1; tick <= seconds * 2; tick++) await act(async () => { mockListeners.timeUpdate?.({ currentTime: tick / 2 }); jest.advanceTimersByTime(500); });
};
const waitFor = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); };
/** Runs `test` while the app moves between states as React Native reports them (`moveTo`). */
async function withAppState(test: (moveTo: (state: AppStateStatus) => Promise<void>) => Promise<void>) {
  let listener: ((state: AppStateStatus) => void) | undefined;
  const subscribe = AppState.addEventListener; const initial = AppState.currentState;
  AppState.addEventListener = ((_type: string, next: (state: AppStateStatus) => void) => { listener = next; return { remove: jest.fn() }; }) as never;
  try {
    await test(async (state) => { await act(async () => { Object.assign(AppState, { currentState: state }); listener?.(state); }); });
  } finally { AppState.addEventListener = subscribe; Object.assign(AppState, { currentState: initial }); }
}
beforeEach(() => { jest.clearAllMocks(); Object.assign(mockNative, { status: 'readyToPlay', playing: true }); });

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

describe('a live that freezes after its first picture', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('is opened again once its picture stops moving for 10 s, and shows it reconnects', async () => {
    const callbacks = props();
    const screen = await render(<NativeLiveSurface {...callbacks} />);
    await firstFrame();
    await playFor(30);
    const movedAt = Date.now() - 500;
    expect(callbacks.onStall).not.toHaveBeenCalled();
    // The provider keeps the connection open but nothing new plays: no error ever comes.
    await waitFor(3_000);
    expect(screen.getByText('Reconnexion au direct…')).toBeTruthy();
    await waitFor(6_000);
    expect(callbacks.onStall).not.toHaveBeenCalled();
    await waitFor(1_000);
    expect(callbacks.onStall).toHaveBeenCalledWith(movedAt);
    await waitFor(30_000);
    expect(callbacks.onStall).toHaveBeenCalledTimes(1);
    expect(callbacks.onEngineFailure).not.toHaveBeenCalled();
    await screen.unmount();
  });

  it('does not count a busy JavaScript thread as a frozen picture', async () => {
    const callbacks = props();
    const screen = await render(<NativeLiveSurface {...callbacks} />);
    await firstFrame();
    await playFor(5);
    // A 12 s classification batch on an iPhone: no tick and no progress get through meanwhile.
    jest.setSystemTime(Date.now() + 12_000);
    await waitFor(1_000);
    expect(callbacks.onStall).not.toHaveBeenCalled();
    await playFor(5);
    expect(callbacks.onStall).not.toHaveBeenCalled();
    await screen.unmount();
  });

  it('is opened again when only the HLS window moves on while the picture stands still', async () => {
    const callbacks = props();
    const screen = await render(<NativeLiveSurface {...callbacks} />);
    await firstFrame();
    await playFor(10);
    // Each playlist refresh moves the window start: the position, counted from it, goes back.
    for (let refresh = 1; refresh <= 4; refresh++) await act(async () => { mockListeners.timeUpdate?.({ currentTime: 10 - refresh * 3 }); jest.advanceTimersByTime(3_000); });
    expect(callbacks.onStall).toHaveBeenCalledTimes(1);
    await screen.unmount();
  });

  it('opens a stream that ended while the app was away as soon as it is back', async () => {
    await withAppState(async (moveTo) => {
      await moveTo('active');
      const callbacks = props();
      const screen = await render(<NativeLiveSurface {...callbacks} />);
      await firstFrame();
      await playFor(5);
      await moveTo('background');
      await act(async () => { mockListeners.playToEnd?.(); });
      await waitFor(5_000);
      expect(callbacks.onStall).not.toHaveBeenCalled();
      mockNative.play.mockClear();
      await moveTo('active');
      expect(callbacks.onStall).toHaveBeenCalledTimes(1);
      expect(mockNative.play).not.toHaveBeenCalled();
      expect(callbacks.onReopen).not.toHaveBeenCalled();
      await screen.unmount();
    });
  });

  it('is opened again at once when its stream ends', async () => {
    const callbacks = props();
    const screen = await render(<NativeLiveSurface {...callbacks} />);
    await firstFrame();
    await act(async () => { mockListeners.playToEnd?.(); });
    expect(callbacks.onStall).toHaveBeenCalledTimes(1);
    await waitFor(20_000);
    expect(callbacks.onStall).toHaveBeenCalledTimes(1);
    await screen.unmount();
  });

  it('counts neither a pause nor the app in the background as a freeze, and plays again back in front', async () => {
    await withAppState(async (moveTo) => {
      const callbacks = props();
      const screen = await render(<NativeLiveSurface {...callbacks} />);
      await firstFrame();
      await screen.rerender(<NativeLiveSurface {...callbacks} paused />);
      await waitFor(60_000);
      await screen.rerender(<NativeLiveSurface {...callbacks} />);
      await playFor(5);
      await waitFor(4_000);
      expect(screen.getByText('Reconnexion au direct…')).toBeTruthy();
      // The system pauses the player as the app leaves. React Native holds timers in the background:
      // what was pending runs once the app is back, before the player reports it plays again.
      mockNative.playing = false;
      await act(async () => { mockListeners.playingChange?.({ isPlaying: false }); });
      await moveTo('background');
      mockNative.play.mockClear();
      await moveTo('active');
      expect(mockNative.play).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('Reconnexion au direct…')).toBeNull();
      await waitFor(1_000);
      expect(callbacks.onSystemPause).not.toHaveBeenCalled();
      expect(callbacks.onReopen).not.toHaveBeenCalled();
      // The pause can also arrive once the app is away. Away for a minute, the live opens again at its
      // edge rather than resume a minute behind; and a long time away is no freeze either.
      await moveTo('background');
      await act(async () => { mockListeners.playingChange?.({ isPlaying: false }); });
      // A last position reported once paused is not the picture playing again.
      await act(async () => { mockListeners.timeUpdate?.({ currentTime: 1_000 }); });
      await waitFor(60_000);
      mockNative.play.mockClear();
      await moveTo('active');
      expect(callbacks.onReopen).toHaveBeenCalledTimes(1);
      expect(mockNative.play).not.toHaveBeenCalled();
      expect(callbacks.onStall).not.toHaveBeenCalled();
      expect(callbacks.onSystemPause).not.toHaveBeenCalled();
      mockNative.playing = true;
      await playFor(20);
      expect(callbacks.onStall).not.toHaveBeenCalled();
      // A player that does not move again is reopened, counted from its last position.
      await waitFor(10_000);
      expect(callbacks.onStall).toHaveBeenCalledTimes(1);
      await screen.unmount();
    });
  });

  it('keeps a pause the viewer made away from the app, in the picture in picture', async () => {
    await withAppState(async (moveTo) => {
      await moveTo('active');
      const callbacks = props();
      const screen = await render(<NativeLiveSurface {...callbacks} />);
      await firstFrame();
      await playFor(5);
      // The picture plays on in the picture in picture; a while later the viewer pauses it there.
      await moveTo('background');
      await waitFor(20_000);
      mockNative.playing = false;
      await act(async () => { mockListeners.playingChange?.({ isPlaying: false }); });
      mockNative.play.mockClear();
      await moveTo('active');
      expect(mockNative.play).not.toHaveBeenCalled();
      expect(callbacks.onSystemPause).toHaveBeenCalledTimes(1);
      await screen.unmount();
    });
  });

  it('reports a pause the system made in front, but neither buffering nor a pause the app asked for', async () => {
    await withAppState(async (moveTo) => {
      await moveTo('active');
      const callbacks = props();
      const screen = await render(<NativeLiveSurface {...callbacks} />);
      await firstFrame();
      await playFor(5);
      // The stream waits for data: the player is loading, not paused.
      Object.assign(mockNative, { status: 'loading', playing: false });
      await act(async () => { mockListeners.playingChange?.({ isPlaying: false }); });
      await waitFor(1_000);
      expect(callbacks.onSystemPause).not.toHaveBeenCalled();
      // Paused by the system while it was loading: it turns ready without playing, and says no more.
      Object.assign(mockNative, { status: 'readyToPlay', playing: false });
      await act(async () => { mockListeners.statusChange?.({ status: 'readyToPlay' }); });
      await waitFor(500);
      expect(callbacks.onSystemPause).toHaveBeenCalledTimes(1);
      // Turning ready and playing at once is no pause.
      Object.assign(mockNative, { status: 'readyToPlay', playing: true });
      await act(async () => { mockListeners.statusChange?.({ status: 'readyToPlay' }); });
      await playFor(2);
      // Another app takes the sound: the ready player stops playing on its own.
      mockNative.playing = false;
      await act(async () => { mockListeners.playingChange?.({ isPlaying: false }); });
      await waitFor(500);
      expect(callbacks.onSystemPause).toHaveBeenCalledTimes(2);
      // The screen shows it paused: no freeze is counted then.
      await screen.rerender(<NativeLiveSurface {...callbacks} paused />);
      await act(async () => { mockListeners.playingChange?.({ isPlaying: false }); });
      await waitFor(60_000);
      expect(callbacks.onSystemPause).toHaveBeenCalledTimes(2);
      expect(callbacks.onStall).not.toHaveBeenCalled();
      await screen.unmount();
    });
  });

  it('is not watched before its first picture: the startup watchdog handles that', async () => {
    const callbacks = props();
    const screen = await render(<NativeLiveSurface {...callbacks} />);
    await act(async () => { mockListeners.playToEnd?.(); });
    await waitFor(10_000);
    expect(callbacks.onStall).not.toHaveBeenCalled();
    expect(callbacks.onEngineFailure).toHaveBeenCalledTimes(1);
    await screen.unmount();
  });

  it('works the same with VLC: a clock that stops, or a stream that stops, reopens it', async () => {
    const frozen = props();
    let screen = await render(<VlcLiveSurface {...frozen} />);
    await act(async () => { vlcView().onPlaying?.(); });
    for (let second = 1; second <= 20; second++) await act(async () => { vlcView().onTimeChanged?.({ value: second * 1000 }); jest.advanceTimersByTime(1_000); });
    expect(frozen.onStall).not.toHaveBeenCalled();
    await waitFor(10_000);
    expect(frozen.onStall).toHaveBeenCalledTimes(1);
    await screen.unmount();

    const ended = props();
    screen = await render(<VlcLiveSurface {...ended} />);
    await act(async () => { vlcView().onPlaying?.(); });
    await act(async () => { vlcView().onStopped?.(); });
    expect(ended.onStall).toHaveBeenCalledTimes(1);
    await screen.unmount();
  });

  it('tells a VLC pause the system made from a short one, and plays VLC again back in front', async () => {
    await withAppState(async (moveTo) => {
      await moveTo('active');
      const callbacks = props();
      const screen = await render(<VlcLiveSurface {...callbacks} />);
      await act(async () => { vlcView().onPlaying?.(); vlcView().onTimeChanged?.({ value: 1_000 }); });
      // Paused then playing again at once: nothing to report.
      await act(async () => { vlcView().onPaused?.(); });
      await waitFor(200);
      await act(async () => { vlcView().onPlaying?.(); });
      await waitFor(1_000);
      expect(callbacks.onSystemPause).not.toHaveBeenCalled();
      // Paused as the app leaves (timers held meanwhile), or once it is away: plays again back in front.
      await act(async () => { vlcView().onPaused?.(); });
      await moveTo('background');
      mockVlcPlay.mockClear();
      await moveTo('active');
      expect(mockVlcPlay).toHaveBeenCalledTimes(1);
      await waitFor(1_000);
      await moveTo('background');
      await act(async () => { vlcView().onPaused?.(); });
      await waitFor(30_000);
      mockVlcPlay.mockClear();
      await moveTo('active');
      expect(callbacks.onReopen).toHaveBeenCalledTimes(1);
      expect(mockVlcPlay).not.toHaveBeenCalled();
      expect(callbacks.onSystemPause).not.toHaveBeenCalled();
      // Paused in front, and it stays paused: shown as a pause.
      await act(async () => { vlcView().onPlaying?.(); vlcView().onPaused?.(); });
      await waitFor(500);
      expect(callbacks.onSystemPause).toHaveBeenCalledTimes(1);
      expect(callbacks.onStall).not.toHaveBeenCalled();
      await screen.unmount();
    });
  });

  it('tells VLC is ready on its first start, or a start after an error, not after each pause', async () => {
    const callbacks = props();
    const screen = await render(<VlcLiveSurface {...callbacks} />);
    await act(async () => { vlcView().onPlaying?.(); });
    await act(async () => { vlcView().onPaused?.(); vlcView().onPlaying?.(); });
    expect(callbacks.onEngineReady).toHaveBeenCalledTimes(1);
    await act(async () => { vlcView().onEncounteredError?.({ message: 'Player encountered an error' }); });
    await act(async () => { vlcView().onPlaying?.(); });
    expect(callbacks.onEngineReady).toHaveBeenCalledTimes(2);
    // Playing again after the error: a stream that then ends is reopened as usual.
    await act(async () => { vlcView().onStopped?.(); });
    expect(callbacks.onStall).toHaveBeenCalledTimes(1);
    await screen.unmount();
  });

  it('leaves a VLC error to the failure path: the stop that follows it is not a freeze', async () => {
    const callbacks = props();
    const screen = await render(<VlcLiveSurface {...callbacks} />);
    await act(async () => { vlcView().onPlaying?.(); });
    await act(async () => { vlcView().onEncounteredError?.({ message: 'Player encountered an error' }); vlcView().onStopped?.(); });
    await waitFor(20_000);
    expect(callbacks.onEngineFailure).toHaveBeenCalledTimes(1);
    expect(callbacks.onStall).not.toHaveBeenCalled();
    await screen.unmount();
  });
});
