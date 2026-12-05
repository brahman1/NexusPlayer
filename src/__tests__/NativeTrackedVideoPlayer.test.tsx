import { act, fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { spacing } from '../theme/tokens';
import { VideoView } from 'expo-video';
import { NativeTrackedVideoPlayer } from '../components/NativeTrackedVideoPlayer';

const mockEvents = new Map<string, (event?: unknown) => void>();
const mockNative = { status: 'readyToPlay', play: jest.fn() };
const mockSave = jest.fn().mockResolvedValue(undefined);
const mockFinish = jest.fn().mockResolvedValue(undefined);
jest.mock('expo', () => ({
  useEvent: () => ({ status: mockNative.status }),
  useEventListener: (_: unknown, event: string, callback: (event?: unknown) => void) => { mockEvents.set(event, callback); },
}));
jest.mock('expo-video', () => ({ useVideoPlayer: () => mockNative, VideoView: jest.fn(() => null) }));
const mockSeriesTracks = jest.fn();
const mockRemember = jest.fn();
jest.mock('../storage/experience', () => ({ experience: { get: () => ({ audioLanguages: [], subtitleLanguage: 'off' }), seriesTracks: (...args: unknown[]) => mockSeriesTracks(...args), rememberSeriesTrack: (...args: unknown[]) => mockRemember(...args) } }));
jest.mock('../repositories/WatchProgressRepository', () => ({ WatchProgressRepository: jest.fn().mockImplementation(() => ({ save: (...args: unknown[]) => mockSave(...args), finish: (...args: unknown[]) => mockFinish(...args) })) }));
beforeEach(() => { jest.clearAllMocks(); mockEvents.clear(); });

it('does not claim video readiness before an actual frame is rendered', async () => {
  const onReady = jest.fn();
  const view = await render(<NativeTrackedVideoPlayer mediaId="movie" mediaKind="movie" name="Film" uri="https://example.test/movie.mp4" resumeSeconds={0} onReady={onReady} />);
  expect(onReady).not.toHaveBeenCalled();
  await act(async () => { jest.mocked(VideoView).mock.calls.at(-1)![0].onFirstFrameRender?.(); });
  expect(onReady).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it('orders progress writes before clearing the finished episode and fires auto-next once', async () => {
  let release: () => void = () => {};
  mockSave.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
  const onEnded = jest.fn();
  const view = await render(<NativeTrackedVideoPlayer mediaId="episode" mediaKind="episode" name="Episode" uri="https://example.test/episode.mp4" resumeSeconds={0} onEnded={onEnded} />);
  await act(async () => { mockEvents.get('sourceLoad')?.({ duration: 1000, availableAudioTracks: [], availableSubtitleTracks: [] }); mockEvents.get('timeUpdate')?.({ currentTime: 20 }); });
  await act(async () => { mockEvents.get('playToEnd')?.(); mockEvents.get('playToEnd')?.(); });
  expect(mockFinish).not.toHaveBeenCalled();
  await act(async () => { release(); });
  expect(mockSave).toHaveBeenCalledWith('episode', 'episode', 20, 1000);
  expect(mockFinish).toHaveBeenCalledTimes(1); expect(onEnded).toHaveBeenCalledTimes(1);
  await view.unmount();
  expect(mockSave).toHaveBeenCalledTimes(1);
});

it('continues to the next episode even if clearing local progress fails', async () => {
  mockFinish.mockRejectedValueOnce(new Error('storage busy'));
  const onEnded = jest.fn().mockRejectedValue(new Error('route disposed'));
  const view = await render(<NativeTrackedVideoPlayer mediaId="episode" mediaKind="episode" name="Episode" uri="https://example.test/episode.mp4" resumeSeconds={0} onEnded={onEnded} />);
  await act(async () => { mockEvents.get('playToEnd')?.(); });
  expect(onEnded).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it.each([[320, 600], [844, 300], [960, 490], [1024, 690]])('keeps the video inside its actual viewport at %sx%s', async (width, height) => {
  const view = await render(<NativeTrackedVideoPlayer mediaId="ep" mediaKind="episode" name="A very long episode title" uri="https://example.test/ep.mp4" resumeSeconds={0} nextEpisode={{ name: 'Next', onPress: jest.fn() }} />);
  await fireEvent(view.getByTestId('native-vod-viewport'), 'layout', { nativeEvent: { layout: { width, height } } });
  const frame = StyleSheet.flatten(view.getByTestId('native-vod-frame').props.style);
  expect(frame.height).toBeLessThanOrEqual(height - spacing.md * 2 - spacing.sm - 56);
  expect(frame.height).toBeGreaterThan(0);
  expect(view.getByLabelText('Lire l’épisode suivant, Next')).toBeTruthy();
  await view.unmount();
});

it('starts an episode with the audio and subtitles chosen in its series, and keeps what the viewer picks next', async () => {
  mockSeriesTracks.mockReturnValue({ audio: { language: 'en' }, subtitle: { language: 'fr' }, at: 1 });
  const native = mockNative as typeof mockNative & { audioTrack?: unknown; subtitleTrack?: unknown };
  const french = { language: 'fr', label: 'Français' }, english = { language: 'en', label: 'English' };
  const subtitles = { language: 'fr', label: 'Français' };
  const view = await render(<NativeTrackedVideoPlayer mediaId="e2" mediaKind="episode" name="Épisode 2" uri="https://example.test/e2.mkv" resumeSeconds={0} tracksFor="show" />);
  await act(async () => { mockEvents.get('sourceLoad')?.({ duration: 1000, availableAudioTracks: [french, english], availableSubtitleTracks: [subtitles] }); });
  // The series' choice wins over the viewer's general settings (subtitles off here).
  expect(native.audioTrack).toBe(english);
  expect(native.subtitleTrack).toBe(subtitles);
  expect(mockSeriesTracks).toHaveBeenCalledWith('show');
  // The player reporting the tracks the app set is not a choice of the viewer.
  await act(async () => { mockEvents.get('audioTrackChange')?.({ audioTrack: english }); mockEvents.get('subtitleTrackChange')?.({ subtitleTrack: subtitles }); });
  expect(mockRemember).not.toHaveBeenCalled();
  await act(async () => { mockEvents.get('audioTrackChange')?.({ audioTrack: french }); mockEvents.get('subtitleTrackChange')?.({ subtitleTrack: null }); });
  expect(mockRemember.mock.calls).toEqual([['show', 'audio', { language: 'fr' }], ['show', 'subtitle', 'off']]);
  await view.unmount();
});
