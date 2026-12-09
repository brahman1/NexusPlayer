import { act, render } from '@testing-library/react-native';
import { LiveWatchLayout } from '../components/LiveWatchLayout';
import { NativeLiveSurface, VlcLiveSurface } from '../components/LivePlaybackSurface';
import { PlayerScreen } from '../screens/PlayerScreen';
import { SQLiteChannelRepository } from '../repositories/SQLiteChannelRepository';
import * as ScreenOrientation from 'expo-screen-orientation';
import { Dimensions } from 'react-native';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../hooks/useViewingConnection', () => ({ useViewingConnection: () => ({ mode: 'auto', offline: false }) }));
jest.mock('../storage/experience', () => ({ experience: { get: () => ({ dataMode: 'auto' }), record: jest.fn() } }));

jest.mock('expo-router', () => ({ Stack: { Screen: () => null }, useLocalSearchParams: () => ({ channelId: 'one' }), useRouter: () => ({ canGoBack: () => true, back: jest.fn(), replace: jest.fn() }) }));
jest.mock('expo-screen-orientation', () => ({ getOrientationLockAsync: jest.fn().mockResolvedValue(2), lockAsync: jest.fn().mockResolvedValue(undefined), OrientationLock: { PORTRAIT_UP: 2, LANDSCAPE: 1 } }));
jest.mock('../components/LivePlaybackSurface', () => ({ NativeLiveSurface: jest.fn(() => null), VlcLiveSurface: jest.fn(() => null) }));
jest.mock('../components/LiveWatchLayout', () => ({ LiveWatchLayout: jest.fn((props) => jest.requireActual('react').createElement(jest.requireActual('react-native').View, null, props.children)) }));
jest.mock('../components/LiveCatalogUI', () => ({ LiveStationSheet: () => null }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
jest.mock('../repositories/LiveCatalogRepository', () => ({ staleLiveCatalog: () => null, LiveCatalogRepository: jest.fn().mockImplementation(() => ({ load: jest.fn(() => new Promise(() => undefined)) })) }));
jest.mock('../repositories/SQLiteChannelRepository');
jest.mock('../storage/database', () => ({ getDatabase: jest.fn() }));
jest.mock('../repositories/AggregationRepository',()=>({aggregationRepository:{canPlay:jest.fn().mockResolvedValue(true)}}));
jest.mock('../repositories/EpgRepository', () => ({ EpgRepository: jest.fn().mockImplementation(() => ({ nowNext: jest.fn().mockResolvedValue([]) })) }));
jest.mock('../services/xtreamImportService', () => ({ diagnoseXtreamAccount: jest.fn(async () => ({ reachable: true, account: null })), resolveXtreamChannelCandidates: jest.fn(async (channel) => [channel, { ...channel, streamUrl: 'https://example.test/live.ts' }]) }));
jest.mock('../services/playbackStrategy', () => ({ engineOrder: () => ['native', 'vlc'], alternateEngine: (engine: string) => engine === 'native' ? 'vlc' : 'native', playbackPreferenceKey: () => 'live', liveFormatOf: () => 'ts' }));
jest.mock('../storage/preferences', () => ({ preferences: { getPlaybackEngine: () => null, setPlaybackEngine: jest.fn(), getLiveFormat: () => null, getVideoContentFit: () => 'contain', setVideoContentFit: jest.fn(), setLiveFormat: jest.fn(), setLastPlayingChannel: jest.fn(), getPreferredLanguages: () => ['fr'], getReduceMotion: () => false, onReduceMotionChange: () => () => undefined } }));

const layout = () => jest.mocked(LiveWatchLayout).mock.calls.at(-1)![0];
const native = () => jest.mocked(NativeLiveSurface).mock.calls.at(-1)![0];
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(SQLiteChannelRepository.prototype.findById).mockResolvedValue({ id: 'one', name: 'FR | TF1 HD', displayName: 'TF1', playlistId: 'source', categoryId: null, streamUrl: 'https://example.test/live.m3u8', tvgId: null, tvgName: null, logoUrl: null, country: 'FR', language: 'fr', isFavorite: false, lastWatchedAt: null });
  jest.mocked(SQLiteChannelRepository.prototype.findAdjacent).mockResolvedValue(null);
  jest.mocked(SQLiteChannelRepository.prototype.listByPlaylist).mockResolvedValue([]);
  jest.mocked(SQLiteChannelRepository.prototype.markWatched).mockResolvedValue(undefined);
  jest.mocked(SQLiteChannelRepository.prototype.setFavorites).mockResolvedValue(undefined);
});

it('controls pause/mute and puts a phone upright again after fullscreen', async () => {
  liveCatalogPreferences.save([{ playlistId: 'source', id: 'one' }], { name: 'My live HD+' });
  // An iPhone: the app is upright again once full screen ends.
  const screenSize = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  const screen = await render(<PlayerScreen />);
  expect(layout().displayTitle).toBe('My live HD+');
  expect(native().channel.name).toBe('FR | TF1 HD');
  await act(async () => { layout().onPause(); layout().onMute(); layout().onFullscreen(); });
  expect(native()).toMatchObject({ paused: true, muted: true });
  expect(layout().fullscreen).toBe(true);
  expect(ScreenOrientation.lockAsync).toHaveBeenCalledWith(1);
  await act(async () => { layout().onFullscreen(); });
  expect(ScreenOrientation.lockAsync).toHaveBeenCalledWith(2);
  expect(SQLiteChannelRepository.prototype.findById).toHaveBeenCalledTimes(1);
  await screen.unmount();
  liveCatalogPreferences.save([{ playlistId: 'source', id: 'one' }], null);
  screenSize.mockRestore();
});

it('retains protocol fallback then switches to the alternate engine only once', async () => {
  const screen = await render(<PlayerScreen />);
  await act(async () => native().onEngineFailure());
  expect(native().channel.streamUrl).toBe('https://example.test/live.ts');
  await act(async () => native().onEngineFailure());
  const vlc = jest.mocked(VlcLiveSurface).mock.calls.at(-1)![0];
  expect(vlc.channel.id).toBe('one');
  const nativeRenders = jest.mocked(NativeLiveSurface).mock.calls.length;
  await act(async () => vlc.onEngineFailure());
  expect(jest.mocked(NativeLiveSurface).mock.calls).toHaveLength(nativeRenders);
  await screen.unmount();
});

it('persists favorites once even on rapid repeated taps', async () => {
  const screen = await render(<PlayerScreen />);
  await act(async () => { layout().onFavorite(); layout().onFavorite(); });
  expect(SQLiteChannelRepository.prototype.setFavorites).toHaveBeenCalledTimes(1);
  expect(SQLiteChannelRepository.prototype.setFavorites).toHaveBeenCalledWith(['one'], true);
  expect(layout().channel.isFavorite).toBe(true);
  await screen.unmount();
});

it('shows a favorite at once while its write waits, and takes it back if the write fails', async () => {
  let fail!: (error: Error) => void;
  jest.mocked(SQLiteChannelRepository.prototype.setFavorites).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  const screen = await render(<PlayerScreen />);
  await act(async () => { layout().onFavorite(); });
  // The import's writes go first: the heart does not wait for them.
  expect(layout().channel.isFavorite).toBe(true);
  await act(async () => { fail(new Error('busy')); });
  expect(layout().channel.isFavorite).toBe(false);
  await screen.unmount();
});
