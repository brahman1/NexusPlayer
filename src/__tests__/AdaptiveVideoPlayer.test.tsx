import { act, fireEvent, render } from '@testing-library/react-native';
import { AdaptiveVideoPlayer } from '../components/AdaptiveVideoPlayer';
import { NativeTrackedVideoPlayer } from '../components/NativeTrackedVideoPlayer';
import { TrackedVideoPlayer } from '../components/TrackedVideoPlayer';
import { preferences } from '../storage/preferences';

jest.mock('../components/NativeTrackedVideoPlayer', () => ({ NativeTrackedVideoPlayer: jest.fn(() => null) }));
jest.mock('../components/TrackedVideoPlayer', () => ({ TrackedVideoPlayer: jest.fn(() => null) }));
jest.mock('../storage/preferences', () => ({ preferences: { getPlaybackEngine: () => null, setPlaybackEngine: jest.fn() } }));
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/NexusUI', () => ({ ActionButton: (props: { label: string; onPress: () => void }) => jest.requireActual('react').createElement(jest.requireActual('react-native').Pressable, { accessibilityLabel: props.label, onPress: props.onPress }) }));
beforeEach(() => jest.clearAllMocks());

it('ends indefinite loading with a retry that retains the last confirmed position', async () => {
  jest.useFakeTimers();
  const timeouts = jest.spyOn(globalThis, 'setTimeout');
  const clear = jest.spyOn(globalThis, 'clearTimeout');
  try {
    const view = await render(<AdaptiveVideoPlayer mediaId="movie" mediaKind="movie" name="Film" resumeSeconds={120} uri="https://example.test/film.mp4" />);
    await act(async () => { jest.mocked(NativeTrackedVideoPlayer).mock.calls.at(-1)![0].onProgress?.(450); jest.advanceTimersByTime(10_000); });
    expect(jest.mocked(TrackedVideoPlayer).mock.calls.at(-1)![0].resumeSeconds).toBe(450);
    await act(async () => { jest.advanceTimersByTime(25_000); });
    expect(view.getByText('Lecture indisponible')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Réessayer'));
    expect(jest.mocked(NativeTrackedVideoPlayer).mock.calls.at(-1)![0].resumeSeconds).toBe(450);
    expect(view.queryByText('Lecture indisponible')).toBeNull();
    const watchdogIndex = timeouts.mock.calls.map((call, index) => call[1] === 10_000 ? index : -1).filter((index) => index >= 0).at(-1)!;
    const watchdog = timeouts.mock.results[watchdogIndex]!.value;
    await view.unmount();
    expect(clear).toHaveBeenCalledWith(watchdog);
  } finally { jest.restoreAllMocks(); jest.clearAllTimers(); jest.useRealTimers(); }
});

it('switches once at the last confirmed position rather than the original resume point', async () => {
  const view = await render(<AdaptiveVideoPlayer mediaId="movie" mediaKind="movie" name="Film" resumeSeconds={120} uri="https://example.test/film.mp4" />);
  const native = jest.mocked(NativeTrackedVideoPlayer).mock.calls.at(-1)![0];
  await act(async () => { native.onProgress?.(750); native.onFatalError?.('decode error'); native.onFatalError?.('duplicate error'); });
  const vlc = jest.mocked(TrackedVideoPlayer).mock.calls.at(-1)![0];
  expect(vlc.resumeSeconds).toBe(750);
  await act(async () => { vlc.onReady?.(); vlc.onFatalError?.('failed again'); });
  expect(jest.mocked(TrackedVideoPlayer).mock.calls.at(-1)![0].resumeSeconds).toBe(750);
  expect(jest.mocked(NativeTrackedVideoPlayer).mock.calls).toHaveLength(1);
  await view.unmount();
});

it('ignores stale engine callbacks after fallback and after a fresh retry', async () => {
  const onProgress = jest.fn();
  const onReady = jest.fn();
  const view = await render(<AdaptiveVideoPlayer mediaId="movie" mediaKind="movie" name="Film" resumeSeconds={120} uri="https://example.test/movie.mp4" onProgress={onProgress} onReady={onReady} />);
  const oldNative = jest.mocked(NativeTrackedVideoPlayer).mock.calls.at(-1)![0];
  await act(async () => { oldNative.onProgress?.(600); oldNative.onFatalError?.('decoder'); });
  const vlc = jest.mocked(TrackedVideoPlayer).mock.calls.at(-1)![0];
  await act(async () => { oldNative.onProgress?.(0); oldNative.onReady?.(); vlc.onFatalError?.('decoder'); });
  expect(onProgress).toHaveBeenCalledTimes(1);
  expect(onReady).not.toHaveBeenCalled();
  expect(preferences.setPlaybackEngine).not.toHaveBeenCalled();
  await fireEvent.press(view.getByLabelText('Réessayer'));
  await act(async () => { oldNative.onProgress?.(5); oldNative.onReady?.(); oldNative.onFatalError?.('late error'); });
  expect(view.queryByText('Lecture indisponible')).toBeNull();
  expect(onProgress).toHaveBeenCalledTimes(1);
  expect(onReady).not.toHaveBeenCalled();
  expect(jest.mocked(NativeTrackedVideoPlayer).mock.calls.at(-1)![0].resumeSeconds).toBe(600);
  await view.unmount();
});
