import { act, fireEvent, render } from '@testing-library/react-native';
import { BackHandler, Platform } from 'react-native';
import { CONTROLS_HIDE_MS, LivePlayerChrome } from '../components/LivePlayerChrome';
import { initializeAppLanguage } from '../i18n';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }) }));

type TVEvent = { eventType: string; eventKeyAction?: number };
let mockRemote: ((event: TVEvent) => void) | null = null;
jest.mock('react-native/Libraries/Components/TV/useTVEventHandler', () => ({ __esModule: true, default: (handler: (event: TVEvent) => void) => { mockRemote = handler; } }));

beforeAll(() => { initializeAppLanguage('fr'); });
beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); mockRemote = null; });

async function setup(extra: Partial<Parameters<typeof LivePlayerChrome>[0]> = {}) {
  const callbacks = { onFullscreen: jest.fn(), onPause: jest.fn(), onMute: jest.fn(), onBack: jest.fn(), onVersions: jest.fn(), onPrevious: jest.fn(), onNext: jest.fn(), onZap: jest.fn(), onChannels: jest.fn() };
  const screen = await render(<LivePlayerChrome channelId="c1" fullscreen muted={false} paused={false} title="TF1" {...callbacks} {...extra} />);
  return { callbacks, screen };
}
const press = async (eventType: string) => { await act(async () => { mockRemote?.({ eventType, eventKeyAction: 0 }); mockRemote?.({ eventType, eventKeyAction: 1 }); }); };

it('zaps with up and down and opens the list with left once the controls are hidden', async () => {
  const { callbacks, screen } = await setup();
  await act(async () => { jest.advanceTimersByTime(CONTROLS_HIDE_MS + 100); });
  expect(screen.queryByTestId('live-video-controls')).toBeNull();
  await press('up'); await press('down'); await press('left');
  expect(callbacks.onZap.mock.calls).toEqual([[1], [-1]]);
  expect(callbacks.onChannels).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('live-video-controls')).toBeNull();
  await press('select');
  expect(screen.getByTestId('live-video-controls')).toBeTruthy();
});

it('leaves arrows to the buttons while the controls are shown', async () => {
  const { callbacks } = await setup();
  await act(async () => { jest.advanceTimersByTime(10); });
  await press('up');
  expect(callbacks.onZap).not.toHaveBeenCalled();
});

it('hides the controls on Back before leaving the player', async () => {
  const added = jest.spyOn(BackHandler, 'addEventListener');
  const { screen } = await setup();
  await act(async () => { jest.advanceTimersByTime(10); });
  const listener = added.mock.calls.at(-1)?.[1] as (() => boolean | null | undefined) | undefined;
  expect(listener).toBeDefined();
  let handled = false;
  await act(async () => { handled = Boolean(listener?.()); });
  expect(handled).toBe(true);
  expect(screen.queryByTestId('live-video-controls')).toBeNull();
});

it('ignores the remote and stays hidden while the channel list is open', async () => {
  const { callbacks, screen } = await setup({ suppressed: true });
  await act(async () => { jest.advanceTimersByTime(10); });
  expect(screen.queryByTestId('live-video-controls')).toBeNull();
  await press('up'); await press('select');
  expect(callbacks.onZap).not.toHaveBeenCalled();
  expect(screen.queryByTestId('live-video-controls')).toBeNull();
});

it('offers a way back to live after a pause', async () => {
  const onLive = jest.fn();
  const { screen } = await setup({ behindLive: true, onLive });
  await act(async () => { jest.advanceTimersByTime(10); });
  await fireEvent.press(screen.getByLabelText('Revenir au direct'));
  expect(onLive).toHaveBeenCalledTimes(1);
});

it('still zaps away from a channel that failed, whose controls stay on screen', async () => {
  const { callbacks, screen } = await setup({ blocked: true });
  await act(async () => { jest.advanceTimersByTime(CONTROLS_HIDE_MS + 100); });
  expect(screen.getByTestId('live-video-controls')).toBeTruthy();
  expect(screen.queryByText('TF1')).toBeNull();
  await press('down'); await press('left');
  expect(callbacks.onZap).toHaveBeenCalledWith(-1);
  expect(callbacks.onChannels).toHaveBeenCalledTimes(1);
});

it('zaps with the channel keys even while the controls are shown', async () => {
  const { callbacks } = await setup();
  await act(async () => { jest.advanceTimersByTime(10); });
  await press('channelUp'); await press('channelDown');
  expect(callbacks.onZap.mock.calls).toEqual([[1], [-1]]);
});

it('returns to the previous channel on a long press of OK, once the controls are hidden', async () => {
  const onRecall = jest.fn();
  await setup({ onRecall });
  await act(async () => { jest.advanceTimersByTime(10); });
  await press('longSelect');
  expect(onRecall).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(CONTROLS_HIDE_MS + 100); });
  await press('longSelect');
  expect(onRecall).toHaveBeenCalledTimes(1);
});

it('hands the digit keys over for channel numbers, controls shown or not', async () => {
  const onDigit = jest.fn();
  await setup({ onDigit });
  await act(async () => { jest.advanceTimersByTime(10); });
  await press('1'); await press('2');
  expect(onDigit.mock.calls).toEqual([['1'], ['2']]);
});

it('gives the focus to the picture as soon as the controls hide, so CH+ always reaches the app', async () => {
  const { screen } = await setup();
  await act(async () => { jest.advanceTimersByTime(10); });
  expect(screen.getByTestId('live-video-touch').props.hasTVPreferredFocus).toBe(false);
  await act(async () => { jest.advanceTimersByTime(CONTROLS_HIDE_MS + 100); });
  expect(screen.queryByTestId('live-video-controls')).toBeNull();
  expect(screen.getByTestId('live-video-touch').props.hasTVPreferredFocus).toBe(true);
});

it('leaves the focus to the channel list while it is open', async () => {
  const { screen } = await setup({ suppressed: true });
  await act(async () => { jest.advanceTimersByTime(CONTROLS_HIDE_MS + 100); });
  expect(screen.getByTestId('live-video-touch').props.hasTVPreferredFocus).toBe(false);
});

it('keeps the controls beside the panel, so the button the viewer is on never goes away', async () => {
  const added = jest.spyOn(BackHandler, 'addEventListener');
  const { callbacks, screen } = await setup({ fullscreen: false });
  await act(async () => { jest.advanceTimersByTime(CONTROLS_HIDE_MS * 3); });
  expect(screen.getByTestId('live-video-controls')).toBeTruthy();
  const pause = screen.getByLabelText('Mettre en pause');
  await press('down'); await press('right');
  await act(async () => { jest.advanceTimersByTime(CONTROLS_HIDE_MS * 3); });
  // The same button, never drawn again: its preferred focus is not taken back from the panel.
  expect(screen.getByLabelText('Mettre en pause')).toBe(pause);
  expect(callbacks.onPause).not.toHaveBeenCalled();
  // Back is the screen's: it leaves the player instead of hiding controls.
  expect(added).not.toHaveBeenCalled();
  // The remote goes from button to button, never onto the picture behind them.
  expect(screen.getByTestId('live-video-touch').props.focusable).toBe(false);
});

it('carries the favorite heart in full screen, where the side panel is hidden', async () => {
  const onFavorite = jest.fn();
  const { screen } = await setup({ onFavorite, isFavorite: false });
  await act(async () => { jest.advanceTimersByTime(10); });
  fireEvent.press(screen.getByLabelText('Ajouter aux favoris'));
  expect(onFavorite).toHaveBeenCalledTimes(1);
});

it('shows a favorite channel as one', async () => {
  const { screen } = await setup({ onFavorite: jest.fn(), isFavorite: true });
  await act(async () => { jest.advanceTimersByTime(10); });
  expect(screen.getByLabelText('Retirer des favoris').props.accessibilityState).toMatchObject({ selected: true });
});

it('leaves the heart to the side panel beside it', async () => {
  const { screen } = await setup({ fullscreen: false, onFavorite: jest.fn(), isFavorite: true });
  await act(async () => { jest.advanceTimersByTime(10); });
  expect(screen.getByLabelText('Mettre en pause')).toBeTruthy();
  expect(screen.queryByLabelText('Retirer des favoris')).toBeNull();
});

it('keeps five buttons at most on a phone picture, the rest in the « ⋯ » menu', async () => {
  jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(false);
  const onFavorite = jest.fn();
  const { callbacks, screen } = await setup({ onFavorite, isFavorite: false });
  const touch = screen.getByTestId('live-video-touch');
  // Back, pause, the channel list, « ⋯ » and full screen (the live badge is not a button while on live).
  expect(screen.getAllByRole('button').filter((button) => button !== touch).length).toBeLessThanOrEqual(5);
  expect(screen.queryByLabelText('Couper le son')).toBeNull();
  const tap = async (element: Parameters<typeof fireEvent.press>[0]) => { await act(async () => { fireEvent.press(element); }); };
  await tap(screen.getByLabelText('Plus d’options'));
  await tap(screen.getByTestId('sheet-mute'));
  expect(callbacks.onMute).toHaveBeenCalledTimes(1);
  await tap(screen.getByLabelText('Plus d’options'));
  await tap(screen.getByTestId('sheet-favorite'));
  expect(onFavorite).toHaveBeenCalledTimes(1);
});
