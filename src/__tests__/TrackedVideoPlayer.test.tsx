import { act, fireEvent, render } from '@testing-library/react-native';
import { LibVlcPlayerView, type LibVlcPlayerViewProps } from 'expo-libvlc-player';
import * as ReactNative from 'react-native';
import { initializeAppLanguage } from '../i18n';
import { TrackedVideoPlayer } from '../components/TrackedVideoPlayer';

const mockSeek = jest.fn().mockResolvedValue(undefined);
const mockPlay = jest.fn();
const mockSave = jest.fn().mockResolvedValue(undefined);
const mockFinish = jest.fn().mockResolvedValue(undefined);
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
const mockSeriesTracks = jest.fn();
const mockRemember = jest.fn();
jest.mock('../storage/experience', () => ({ experience: { get: () => ({ audioLanguages: ['en'], subtitleLanguage: 'fr' }), seriesTracks: (...args: unknown[]) => mockSeriesTracks(...args), rememberSeriesTrack: (...args: unknown[]) => mockRemember(...args) } }));
jest.mock('expo-screen-orientation', () => ({ unlockAsync: jest.fn().mockResolvedValue(undefined), lockAsync: jest.fn(), OrientationLock: { LANDSCAPE: 1 } }));
jest.mock('@react-native-community/slider', () => 'Slider');
jest.mock('../repositories/WatchProgressRepository', () => ({ WatchProgressRepository: jest.fn().mockImplementation(() => ({ save: (...args: unknown[]) => mockSave(...args), finish: (...args: unknown[]) => mockFinish(...args) })) }));
jest.mock('expo-libvlc-player', () => ({
  LibVlcPlayerView: jest.fn(function MockVlc(props) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('react').useImperativeHandle(props.ref, () => ({ seek: mockSeek, play: mockPlay, stop: jest.fn() }));
    return null;
  }),
}));
const events = () => jest.mocked(LibVlcPlayerView).mock.calls.at(-1)![0] as LibVlcPlayerViewProps;

describe('VLC seek coordination', () => {
  beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); });
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); initializeAppLanguage('fr'); });
  it('coalesces taps, ignores stale timestamps and saves only the confirmed target', async () => {
    const view = await render(<TrackedVideoPlayer mediaId="film" mediaKind="movie" name="Film" resumeSeconds={0} uri="https://example.test/movie.mp4" />);
    await act(async () => { events().onFirstPlay?.({ media: { length: 1000000, seekable: true } } as never); events().onTimeChanged?.({ value: 60000 }); });
    mockSave.mockClear();
    await fireEvent.press(view.getByLabelText('+30 s'));
    await fireEvent.press(view.getByLabelText('+30 s'));
    await act(async () => { jest.advanceTimersByTime(150); });
    expect(mockSeek).toHaveBeenCalledTimes(1);
    expect(mockSeek).toHaveBeenCalledWith(0.12, 'position');
    expect(mockPlay).not.toHaveBeenCalled();
    await act(async () => { events().onTimeChanged?.({ value: 61000 }); });
    expect(mockSave).not.toHaveBeenCalled();
    await act(async () => { events().onTimeChanged?.({ value: 120000 }); });
    expect(mockSave).toHaveBeenCalledWith('film', 'movie', 120, 1000);
    await view.unmount();
  });
  it('does not treat a buffering/playing event as proof that the seek completed', async () => {
    const view = await render(<TrackedVideoPlayer mediaId="film" mediaKind="movie" name="Film" resumeSeconds={0} uri="https://example.test/movie.mp4" />);
    await act(async () => { events().onFirstPlay?.({ media: { length: 1000000, seekable: true } } as never); });
    await fireEvent.press(view.getByLabelText('+30 s'));
    await act(async () => { jest.advanceTimersByTime(150); });
    await act(async () => { events().onPlaying?.(); events().onBuffering?.({ value: 100 }); jest.advanceTimersByTime(8000); });
    expect(view.getByText(/position demandée n’a pas été confirmée/)).toBeTruthy();
    await view.unmount();
  });

  it('starts an episode with the tracks chosen in its series, and keeps what the viewer picks', async () => {
    initializeAppLanguage('fr');
    mockSeriesTracks.mockReturnValue({ audio: { language: 'fr' }, subtitle: 'off', at: 1 });
    const view = await render(<TrackedVideoPlayer mediaId="e2" mediaKind="episode" name="Épisode 2" resumeSeconds={0} uri="https://example.test/e2.mkv" tracksFor="show" />);
    await act(async () => { events().onESAdded?.({ audio: [{ id: 1, name: 'English' }, { id: 2, name: 'Français' }], subtitle: [{ id: 3, name: 'Français' }], video: [] } as never); });
    // The series' choice wins over the viewer's settings (English audio, French subtitles).
    expect(events().tracks).toMatchObject({ audio: 2, subtitle: -1 });
    expect(mockRemember).not.toHaveBeenCalled();
    await fireEvent.press(view.getByLabelText('Audio'));
    // The stream's 'English' reads in the viewer's language.
    await fireEvent.press(view.getByText('Anglais'));
    expect(mockRemember).toHaveBeenLastCalledWith('show', 'audio', { language: 'en' });
    await view.unmount();
  });

  it('waits for the final save and advances once even if progress cleanup fails', async () => {
    let release: () => void = () => {};
    mockSave.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    mockFinish.mockRejectedValueOnce(new Error('storage busy'));
    const ended = jest.fn().mockRejectedValue(new Error('route disposed'));
    const view = await render(<TrackedVideoPlayer mediaId="ep" mediaKind="episode" name="Episode" resumeSeconds={0} uri="https://example.test/ep.mp4" onEnded={ended} />);
    await act(async () => { events().onFirstPlay?.({ media: { length: 1000000, seekable: true } } as never); events().onTimeChanged?.({ value: 999000 }); events().onPositionChanged?.({ value: 0.999 }); });
    await act(async () => { events().onStopped?.(); events().onStopped?.(); });
    expect(mockFinish).not.toHaveBeenCalled();
    await act(async () => { release(); });
    expect(mockFinish).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledTimes(1);
    await view.unmount();
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it.each(['fr', 'en'] as const)('uses an accessible compact fullscreen toolbar and pauses auto-hide during track selection in %s', async (language) => {
    initializeAppLanguage(language);
    jest.spyOn(jest.requireActual('react-native') as typeof ReactNative, 'useWindowDimensions').mockReturnValue({ width: 844, height: 390, scale: 3, fontScale: 1.5 });
    const next = jest.fn();
    const view = await render(<TrackedVideoPlayer mediaId="ep" mediaKind="episode" name="Episode" resumeSeconds={0} uri="https://example.test/ep.mp4" nextEpisode={{ name: 'Next', onPress: next }} />);
    await fireEvent.press(view.getByLabelText(language === 'fr' ? 'Plein écran' : 'Full screen'));
    expect(view.queryByText(language === 'fr' ? 'Quitter le plein écran' : 'Exit full screen')).toBeNull();
    expect(view.getByLabelText(language === 'fr' ? 'Quitter le plein écran' : 'Exit full screen')).toBeTruthy();
    await fireEvent.press(view.getByLabelText(language === 'fr' ? 'Lire l’épisode suivant, Next' : 'Play next episode, Next'));
    expect(next).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByLabelText('Audio'));
    await act(async () => { jest.advanceTimersByTime(10_000); });
    expect(view.getByLabelText('Audio')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Audio'));
    await act(async () => { jest.advanceTimersByTime(3600); });
    expect(view.queryByLabelText('Audio')).toBeNull();
    await view.unmount();
  });
});
