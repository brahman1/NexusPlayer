import { act, fireEvent, render } from '@testing-library/react-native';
import { BackHandler, Platform } from 'react-native';
import { VideoView } from 'expo-video';
import { VOD_CONTROLS_HIDE_MS, VodRemoteChrome } from '../components/VodRemoteChrome';
import { NativeTrackedVideoPlayer } from '../components/NativeTrackedVideoPlayer';
import { initializeAppLanguage } from '../i18n';
import { experience } from '../storage/experience';

// A film or an episode on a TV, driven by the remote alone.
type TVEvent = { eventType: string; eventKeyAction?: number };
let mockRemote: ((event: TVEvent) => void) | null = null;
jest.mock('react-native/Libraries/Components/TV/useTVEventHandler', () => ({ __esModule: true, default: (handler: (event: TVEvent) => void) => { mockRemote = handler; } }));
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
const mockEvents = new Map<string, (event?: unknown) => void>();
const mockNative = { status: 'readyToPlay', play: jest.fn(), pause: jest.fn(), seekBy: jest.fn() };
jest.mock('expo', () => ({
  useEvent: () => ({ status: mockNative.status }),
  useEventListener: (_: unknown, event: string, callback: (event?: unknown) => void) => { mockEvents.set(event, callback); },
}));
jest.mock('expo-video', () => ({ useVideoPlayer: () => mockNative, VideoView: jest.fn(() => null) }));
jest.mock('../storage/experience', () => ({ experience: { get: () => ({ audioLanguages: ['fr'], subtitleLanguage: 'off' }), seriesTracks: () => null, rememberSeriesTrack: jest.fn() } }));
jest.mock('../repositories/WatchProgressRepository', () => ({ WatchProgressRepository: jest.fn().mockImplementation(() => ({ save: jest.fn().mockResolvedValue(undefined), finish: jest.fn().mockResolvedValue(undefined) })) }));

beforeAll(() => { initializeAppLanguage('fr'); });
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks(); mockEvents.clear();
  jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); mockRemote = null; });

// Android TV reports a key press, then its release: the bar acts once, on the release.
const press = async (eventType: string) => { await act(async () => { mockRemote?.({ eventType, eventKeyAction: 0 }); mockRemote?.({ eventType, eventKeyAction: 1 }); }); };

async function chrome(extra: Partial<Parameters<typeof VodRemoteChrome>[0]> = {}) {
  const callbacks = { onTogglePause: jest.fn(), onSeek: jest.fn() };
  const screen = await render(<VodRemoteChrome title="La casa de papel · S1 E1" paused={false} position={65} duration={3000} {...callbacks} {...extra} />);
  await act(async () => { jest.advanceTimersByTime(10); });
  return { callbacks, screen };
}

describe('the remote over a film', () => {
  it('keeps the focus on the picture, where OK pauses at the first press', async () => {
    const { callbacks, screen } = await chrome();
    const anchor = screen.getByTestId('vod-remote-anchor');
    expect(anchor.props.hasTVPreferredFocus ?? anchor.props.focusable).toBe(true);
    await act(async () => { fireEvent.press(anchor); });
    expect(callbacks.onTogglePause).toHaveBeenCalledTimes(1);
  });

  it('goes back and forward ten seconds with Left and Right, once per press', async () => {
    const { callbacks } = await chrome();
    await press('right'); await press('right'); await press('left'); await press('fastForward');
    expect(callbacks.onSeek.mock.calls).toEqual([[10], [10], [-10], [10]]);
  });

  it('shows the title and the time, then hides them while the film plays', async () => {
    const { screen } = await chrome();
    expect(screen.getByText('La casa de papel · S1 E1')).toBeTruthy();
    expect(screen.getByText('1:05')).toBeTruthy();
    expect(screen.getByText('50:00')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(VOD_CONTROLS_HIDE_MS + 100); });
    expect(screen.queryByTestId('vod-remote-bar')).toBeNull();
    await press('right');
    expect(screen.getByTestId('vod-remote-bar')).toBeTruthy();
  });

  it('keeps the bar while the film is paused', async () => {
    const { screen } = await chrome({ paused: true });
    await act(async () => { jest.advanceTimersByTime(VOD_CONTROLS_HIDE_MS * 3); });
    expect(screen.getByTestId('vod-remote-bar')).toBeTruthy();
  });

  it('reaches « Épisode suivant » with Down, where Left and Right no longer move the film', async () => {
    const next = jest.fn();
    const { callbacks, screen } = await chrome({ nextEpisode: { name: 'Épisode 2', onPress: next } });
    await press('down');
    const button = screen.getByLabelText('Lire l’épisode suivant, Épisode 2');
    expect(button.props.hasTVPreferredFocus ?? true).toBe(true);
    expect(screen.getByTestId('vod-remote-anchor').props.hasTVPreferredFocus).toBeFalsy();
    await press('right');
    expect(callbacks.onSeek).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(button); });
    expect(next).toHaveBeenCalledTimes(1);
    await press('up'); await press('right');
    expect(callbacks.onSeek).toHaveBeenCalledWith(10);
  });

  it('hides the bar on the first Back, and leaves the second one to leave the player', async () => {
    const added = jest.spyOn(BackHandler, 'addEventListener');
    const { screen } = await chrome();
    const listener = added.mock.calls.at(-1)?.[1] as (() => boolean | null | undefined) | undefined;
    expect(listener).toBeDefined();
    let handled = false;
    await act(async () => { handled = Boolean(listener?.()); });
    expect(handled).toBe(true);
    expect(screen.queryByTestId('vod-remote-bar')).toBeNull();
    // Hidden: Back is no longer held, the player can be left.
    expect(added.mock.results.at(-1)?.value.remove).toBeDefined();
  });

  it('lets the next-episode card hold the remote while it is shown', async () => {
    const { callbacks, screen } = await chrome({ suppressed: true });
    await press('right'); await press('playPause');
    expect(callbacks.onSeek).not.toHaveBeenCalled();
    expect(callbacks.onTogglePause).not.toHaveBeenCalled();
    expect(screen.queryByTestId('vod-remote-anchor')).toBeNull();
    expect(screen.queryByTestId('vod-remote-bar')).toBeNull();
  });
});

describe('the audio and subtitles from the remote', () => {
  const option = (key: string, label: string, active = false, mark: string | null = null) => ({ key, label, active, mark, onSelect: jest.fn() });

  it('reaches Audio with Down, opens the list on the track playing, and keeps the film where it is', async () => {
    const audio = [option('fr', 'Français', true, 'VF'), option('en', 'Anglais')];
    const { callbacks, screen } = await chrome({ audio, subtitles: [option('off', 'Désactivés', true), option('en', 'Anglais')], nextEpisode: { name: 'Épisode 2', onPress: jest.fn() } });
    expect(screen.getByText(/▼ : audio, sous-titres, épisode suivant/)).toBeTruthy();
    await press('down');
    const button = screen.getByLabelText('Choisir la langue audio');
    expect(button.props.hasTVPreferredFocus ?? true).toBe(true);
    await act(async () => { fireEvent.press(button); });
    expect(screen.getByTestId('vod-track-list')).toBeTruthy();
    expect(screen.getByText('Langue audio')).toBeTruthy();
    expect(screen.getByText('VF')).toBeTruthy();
    expect(screen.getByLabelText('Français').props.accessibilityState).toEqual({ selected: true });
    // The arrows move along the list, never the film; the list stays open as long as the viewer reads it.
    await press('down'); await press('right'); await press('left');
    await act(async () => { jest.advanceTimersByTime(VOD_CONTROLS_HIDE_MS * 3); });
    expect(callbacks.onSeek).not.toHaveBeenCalled();
    expect(screen.getByTestId('vod-track-list')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByLabelText('Anglais')); });
    expect(audio[1]!.onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('vod-track-list')).toBeNull();
    expect(screen.getByTestId('vod-remote-bar')).toBeTruthy();
  });

  it('closes the list on the first Back, and keeps the bar', async () => {
    const added = jest.spyOn(BackHandler, 'addEventListener');
    const { screen } = await chrome({ subtitles: [option('off', 'Désactivés', true), option('fr', 'Français')] });
    await press('down');
    await act(async () => { fireEvent.press(screen.getByLabelText('Choisir les sous-titres')); });
    expect(screen.getByText('Désactivés')).toBeTruthy();
    await act(async () => { (added.mock.calls.at(-1)?.[1] as () => boolean)(); });
    expect(screen.queryByTestId('vod-track-list')).toBeNull();
    expect(screen.getByTestId('vod-remote-bar')).toBeTruthy();
  });

  it('shows no button where there is nothing to choose', async () => {
    const { screen } = await chrome({ audio: [option('fr', 'Français', true)], subtitles: [option('off', 'Désactivés', true)] });
    expect(screen.queryByLabelText('Choisir la langue audio')).toBeNull();
    expect(screen.queryByLabelText('Choisir les sous-titres')).toBeNull();
    expect(screen.getByText('OK : pause · ◀ ▶ : 10 s')).toBeTruthy();
  });
});

describe('the native player on a TV', () => {
  it('lists the tracks of the stream, plays the one chosen and keeps it for the series', async () => {
    const french = { id: 'a1', language: 'fr', label: 'Français' };
    const english = { id: 'a2', language: 'en', label: 'English' };
    const subtitle = { id: 's1', language: 'fr', label: 'Français' };
    const spanish = { id: 's2', language: 'es', label: 'Español' };
    const view = await render(<NativeTrackedVideoPlayer mediaId="e1" mediaKind="episode" name="Épisode 1" uri="https://example.test/e1.mp4" resumeSeconds={0} tracksFor="casa" />);
    await act(async () => { mockEvents.get('sourceLoad')?.({ duration: 3000, availableAudioTracks: [english, french], availableSubtitleTracks: [spanish, subtitle] }); });
    // The viewer's language is set at once.
    expect((mockNative as unknown as { audioTrack?: unknown }).audioTrack).toBe(french);
    await press('down');
    await act(async () => { fireEvent.press(view.getByLabelText('Choisir la langue audio')); });
    // Their language first and marked, the others named in theirs.
    expect(view.getAllByRole('button').map((node) => node.props.accessibilityLabel).filter((label) => label === 'Français' || label === 'Anglais')).toEqual(['Français', 'Anglais']);
    expect(view.getByText('VF')).toBeTruthy();
    await act(async () => { fireEvent.press(view.getByLabelText('Anglais')); });
    expect((mockNative as unknown as { audioTrack?: unknown }).audioTrack).toBe(english);
    await act(async () => { mockEvents.get('audioTrackChange')?.({ audioTrack: english }); });
    expect(experience.rememberSeriesTrack).toHaveBeenCalledWith('casa', 'audio', { language: 'en' });
    await act(async () => { fireEvent.press(view.getByLabelText('Choisir la langue audio')); });
    expect(view.getByLabelText('Anglais').props.accessibilityState).toEqual({ selected: true });
    await act(async () => { fireEvent.press(view.getByLabelText('Anglais')); });
    // Subtitles off in the settings: the list still starts with the app's language, after « Désactivés ».
    await act(async () => { fireEvent.press(view.getByLabelText('Choisir les sous-titres')); });
    expect(view.getAllByRole('button').map((node) => node.props.accessibilityLabel).filter((label) => ['Désactivés', 'Français', 'Espagnol'].includes(label))).toEqual(['Désactivés', 'Français', 'Espagnol']);
    await view.unmount();
  });


  it('fills the screen without the system controls, and the remote drives the film', async () => {
    const onFullscreenChange = jest.fn();
    const view = await render(<NativeTrackedVideoPlayer mediaId="m" mediaKind="movie" name="Film" uri="https://example.test/film.mp4" resumeSeconds={0} onFullscreenChange={onFullscreenChange} />);
    await act(async () => { jest.advanceTimersByTime(10); });
    expect(onFullscreenChange).toHaveBeenCalledWith(true);
    expect(jest.mocked(VideoView).mock.calls.at(-1)![0].nativeControls).toBe(false);
    await act(async () => { mockEvents.get('sourceLoad')?.({ duration: 3000, availableAudioTracks: [], availableSubtitleTracks: [] }); mockEvents.get('timeUpdate')?.({ currentTime: 100 }); });
    await press('right');
    expect(mockNative.seekBy).toHaveBeenCalledWith(10);
    expect(view.getByText('1:50')).toBeTruthy();
    // Back to the start at most: never before 0.
    for (let n = 0; n < 15; n++) await press('left');
    expect(mockNative.seekBy.mock.calls.slice(1).reduce((sum, [step]) => sum + step, 0)).toBe(-110);
    await act(async () => { fireEvent.press(view.getByTestId('vod-remote-anchor')); });
    expect(mockNative.pause).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.press(view.getByTestId('vod-remote-anchor')); });
    expect(mockNative.play).toHaveBeenCalled();
    await view.unmount();
  });
});
