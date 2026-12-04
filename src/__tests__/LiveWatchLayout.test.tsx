import { act, fireEvent, render } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import * as ReactNative from 'react-native';
import { LiveWatchLayout } from '../components/LiveWatchLayout';
import { CONTROLS_HIDE_MS } from '../components/LivePlayerChrome';
import { initializeAppLanguage } from '../i18n';
import type { Channel } from '../types/domain';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-router', () => ({ Stack: { Screen: () => null } }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, left: 30, right: 20, bottom: 20 }), SafeAreaView: jest.requireActual('react-native').View }));
jest.mock('../repositories/EpgRepository', () => ({ EpgRepository: jest.fn() }));

const channel: Channel = { id: 'one', name: 'FR | TF1 HD', displayName: 'Old name', playlistId: 'source', categoryId: null, streamUrl: 'https://example.test/live.m3u8', tvgId: null, tvgName: null, logoUrl: null, language: 'fr', country: 'FR', isFavorite: false, lastWatchedAt: null };
const props = () => ({ channel, programmes: [], related: [], fullscreen: false, paused: false, muted: false, switching: false, favoriteBusy: false, error: null, playbackProblem: false,
  onBack: jest.fn(), onFullscreen: jest.fn(), onPause: jest.fn(), onMute: jest.fn(), onFavorite: jest.fn(), onVersions: jest.fn(), onRelated: jest.fn(), onPrevious: jest.fn(), onNext: jest.fn() });
beforeEach(() => { jest.useFakeTimers(); jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false); initializeAppLanguage('fr'); });
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); initializeAppLanguage('fr'); });

it('places the fullscreen action inside the picture and hides/reveals the chrome', async () => {
  const callbacks = props();
  const screen = await render(<LiveWatchLayout {...callbacks}><View /></LiveWatchLayout>);
  expect(screen.queryByText('Plein écran')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Plein écran'));
  expect(callbacks.onFullscreen).toHaveBeenCalledTimes(1);
  await act(async () => { jest.advanceTimersByTime(CONTROLS_HIDE_MS + 100); });
  expect(screen.queryByTestId('live-video-controls')).toBeNull();
  await fireEvent.press(screen.getByTestId('live-video-touch'));
  expect(screen.getByLabelText('Plein écran')).toBeTruthy();
  expect(screen.getByText('Votre source ne fournit pas de programme TV pour le moment.')).toBeTruthy();
  await screen.unmount();
});

it('keeps the same mounted video when entering and exiting fullscreen', async () => {
  let mounts = 0;
  function Probe() { useEffect(() => { mounts++; }, []); return <View testID="video-probe" />; }
  const callbacks = props();
  const screen = await render(<LiveWatchLayout {...callbacks}><Probe /></LiveWatchLayout>);
  await screen.rerender(<LiveWatchLayout {...callbacks} fullscreen><Probe /></LiveWatchLayout>);
  expect(screen.queryByTestId('live-watch-information')).toBeNull();
  expect(screen.getByTestId('video-probe')).toBeTruthy();
  await screen.rerender(<LiveWatchLayout {...callbacks}><Probe /></LiveWatchLayout>);
  expect(mounts).toBe(1);
  await screen.unmount();
});

it('keeps pause and error actions accessible and does not cover the error retry target', async () => {
  const screen = await render(<LiveWatchLayout {...props()} paused playbackProblem><View /></LiveWatchLayout>);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(screen.getByLabelText('Reprendre la lecture')).toBeTruthy();
  expect(screen.getByTestId('live-video-touch').props.pointerEvents).toBe('none');
  await screen.unmount();
});

it('uses the English interface and does not display raw provider markers', async () => {
  initializeAppLanguage('en');
  const screen = await render(<LiveWatchLayout {...props()} channel={{ ...channel, name: '#### General HD/4K ####' }}><View /></LiveWatchLayout>);
  expect(screen.getAllByText('Live channel')).toHaveLength(1);
  expect(screen.getByLabelText('Full screen')).toBeTruthy();
  expect(screen.queryByText(/####/)).toBeNull();
  expect(screen.getByText('Your live TV')).toBeTruthy();
  await screen.unmount();
});

it('switches programme/channel panels without remounting the video and keeps favorite controls accessible', async () => {
  jest.spyOn(jest.requireActual('react-native') as typeof ReactNative, 'useWindowDimensions').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1.5 });
  let mounts = 0;
  function Probe() { useEffect(() => { mounts++; }, []); return <View testID="mobile-video" />; }
  const callbacks = props();
  const screen = await render(<LiveWatchLayout {...callbacks}><Probe /></LiveWatchLayout>);
  // The short-name logo fallback is not a second title.
  expect(screen.getAllByText('TF1')).toHaveLength(1);
  expect(screen.queryByTestId('live-channels-panel')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Chaînes'));
  expect(screen.getByTestId('live-channels-panel')).toBeTruthy();
  expect(screen.queryByTestId('live-programme-panel')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Ajouter aux favoris'));
  expect(callbacks.onFavorite).toHaveBeenCalledTimes(1);
  expect(mounts).toBe(1);
  await screen.unmount();
});

it('does not auto-hide controls from a screen-reader user', async () => {
  jest.mocked(AccessibilityInfo.isScreenReaderEnabled).mockResolvedValue(true);
  const screen = await render(<LiveWatchLayout {...props()}><View /></LiveWatchLayout>);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(screen.getByLabelText('Plein écran')).toBeTruthy();
  await screen.unmount();
});

it.each([[320, 740, false], [800, 369, true], [1024, 768, true]])('adapts its columns and video viewport at %sx%s', async (width, height, wide) => {
  jest.spyOn(jest.requireActual('react-native') as typeof ReactNative, 'useWindowDimensions').mockReturnValue({ width, height, scale: 2, fontScale: 1 });
  const screen = await render(<LiveWatchLayout {...props()}><View /></LiveWatchLayout>);
  expect(StyleSheet.flatten(screen.getByTestId('live-watch-body').props.style).flexDirection === 'row').toBe(wide);
  const measuredWidth = wide ? 400 : width;
  await fireEvent(screen.getByTestId('live-watch-stage'), 'layout', { nativeEvent: { layout: { width: measuredWidth, height: 200, x: 0, y: 0 } } });
  const style = StyleSheet.flatten(screen.getByTestId('live-watch-stage').props.style);
  expect(style.height).toBe(Math.min(measuredWidth * 9 / 16, height * (wide ? 0.7 : 0.48)));
  expect(style.width).toBe('100%');
  await screen.unmount();
});
