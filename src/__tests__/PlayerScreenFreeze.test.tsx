import { act, render } from '@testing-library/react-native';
import { LiveFailurePanel } from '../components/LiveFailurePanel';
import { LiveWatchLayout } from '../components/LiveWatchLayout';
import { PlayerScreen } from '../screens/PlayerScreen';
import { SQLiteChannelRepository } from '../repositories/SQLiteChannelRepository';
import { preferences } from '../storage/preferences';
import type { Channel } from '../types/domain';

// A live that freezes after it played, as the player screen handles it: TF1 in two versions (A in full
// HD, B in HD), each at two addresses (.m3u8 and .ts), played by the native engine, then VLC.
type Surface = { engine: string; channel: Channel; paused: boolean; reconnecting?: boolean; onEngineReady: () => void; onEngineFailure: () => void; onStall: (frozenAt: number) => void; onSystemPause: () => void; onReopen: () => void };
let mockSurface: Surface | null = null;
// Each player opened, in order: reopening a stream is a new player (the screen keys it on its generation).
const mockOpened: string[] = [];
function mockVersion(id: string, quality: string) {
  return { id, name: `FR | TF1 ${quality.toUpperCase()}`, displayName: 'TF1', playlistId: 'source', categoryId: null, streamUrl: `https://example.test/${id}.m3u8`, tvgId: null, tvgName: null, logoUrl: null, country: 'FR', language: 'fr', isFavorite: false, lastWatchedAt: null, quality, searchText: '' };
}
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../hooks/useViewingConnection', () => ({ useViewingConnection: () => ({ mode: 'auto', offline: false }) }));
jest.mock('../storage/experience', () => ({ experience: { get: () => ({ dataMode: 'auto' }), record: jest.fn() } }));
jest.mock('expo-router', () => ({ Stack: { Screen: () => null }, useLocalSearchParams: () => ({ channelId: 'A' }), useRouter: () => ({ canGoBack: () => true, back: jest.fn(), replace: jest.fn() }) }));
jest.mock('expo-screen-orientation', () => ({ getOrientationLockAsync: jest.fn().mockResolvedValue(2), lockAsync: jest.fn().mockResolvedValue(undefined), OrientationLock: { LANDSCAPE: 1 } }));
jest.mock('../components/LivePlaybackSurface', () => {
  const surface = (engine: string) => jest.fn(function MockSurface(props: Surface) {
    jest.requireActual('react').useState(() => mockOpened.push(`${engine} ${props.channel.streamUrl.replace('https://example.test/', '')}`));
    mockSurface = { ...props, engine };
    return null;
  });
  return { NativeLiveSurface: surface('native'), VlcLiveSurface: surface('vlc') };
});
jest.mock('../components/LiveWatchLayout', () => ({ LiveWatchLayout: jest.fn((props) => jest.requireActual('react').createElement(jest.requireActual('react-native').View, null, props.overlay, props.children)) }));
jest.mock('../components/LiveFailurePanel', () => ({ LiveFailurePanel: jest.fn(() => null) }));
jest.mock('../components/CopyNotice', () => ({ CopyNotice: () => null }));
jest.mock('../components/LiveCatalogUI', () => ({ LiveStationSheet: () => null }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
jest.mock('../repositories/LiveCatalogRepository', () => ({ staleLiveCatalog: () => null, LiveCatalogRepository: jest.fn().mockImplementation(() => ({ load: jest.fn(() => new Promise(() => undefined)) })) }));
jest.mock('../repositories/SQLiteChannelRepository');
jest.mock('../storage/database', () => ({ getDatabase: jest.fn() }));
jest.mock('../repositories/AggregationRepository', () => ({ aggregationRepository: { canPlay: jest.fn().mockResolvedValue(true) } }));
jest.mock('../repositories/EpgRepository', () => ({ EpgRepository: jest.fn().mockImplementation(() => ({ nowNext: jest.fn().mockResolvedValue([]) })) }));
jest.mock('../services/xtreamImportService', () => ({ diagnoseXtreamAccount: jest.fn(async () => ({ reachable: true, account: null })), resolveXtreamChannelCandidates: jest.fn(async (channel) => [channel, { ...channel, streamUrl: channel.streamUrl.replace('.m3u8', '.ts') }]) }));
jest.mock('../services/playbackStrategy', () => ({ engineOrder: () => ['native', 'vlc'], alternateEngine: (engine: string) => engine === 'native' ? 'vlc' : 'native', playbackPreferenceKey: () => 'live', liveFormatOf: (url: string) => url.endsWith('.ts') ? 'ts' : 'hls' }));
jest.mock('../storage/preferences', () => ({ preferences: { getPlaybackEngine: () => null, setPlaybackEngine: jest.fn(), getLiveFormat: () => null, getVideoContentFit: () => 'contain', setVideoContentFit: jest.fn(), setLiveFormat: jest.fn(), setLastPlayingChannel: jest.fn(), getPreferredLanguages: () => ['fr'], getReduceMotion: () => false, onReduceMotionChange: () => () => undefined } }));
jest.mock('../services/liveCatalog', () => {
  const actual = jest.requireActual('../services/liveCatalog');
  const station = { id: 'tf1', name: 'TF1', network: null, theme: 'general', country: 'FR', logoUrl: null, variants: [mockVersion('A', 'fhd'), mockVersion('B', 'hd')], searchText: '', sortKey: '', isFavorite: false, lastWatchedAt: null };
  return { ...actual, buildLiveCatalog: () => [station], bestLiveVariant: (choice: typeof station) => choice.variants[0] };
});

const surface = () => mockSurface!;
const layout = () => jest.mocked(LiveWatchLayout).mock.calls.at(-1)![0];
/** Time passes: timers fire, then what they started settles. */
const wait = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); await act(async () => undefined); };
const play = async () => { await act(async () => surface().onEngineReady()); };
/** The picture played, then stood still for ten seconds. */
const freeze = async () => { await act(async () => surface().onStall(Date.now() - 10_000)); };
/** The picture plays, then freezes, `times` times in a row. */
const playThenFreeze = async (times: number) => { for (let index = 0; index < times; index++) { await play(); await freeze(); } };
let info: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockOpened.length = 0; mockSurface = null;
  info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
  jest.mocked(SQLiteChannelRepository.prototype.findById).mockImplementation(async (id: string) => mockVersion(id, id === 'A' ? 'fhd' : 'hd') as never);
  jest.mocked(SQLiteChannelRepository.prototype.findAdjacent).mockResolvedValue(null);
  jest.mocked(SQLiteChannelRepository.prototype.listByPlaylist).mockResolvedValue([]);
  jest.mocked(SQLiteChannelRepository.prototype.markWatched).mockResolvedValue(undefined);
});
afterEach(() => { info.mockRestore(); jest.useRealTimers(); });

it('opens the same address again when the picture freezes, and keeps what plays first next time', async () => {
  const screen = await render(<PlayerScreen />);
  expect(mockOpened).toEqual(['native A.m3u8']);
  await play();
  expect(surface().reconnecting).toBe(false);
  jest.mocked(preferences.setLiveFormat).mockClear(); jest.mocked(preferences.setPlaybackEngine).mockClear();
  await wait(60_000);
  await freeze();
  // A new player on the same address, waiting as a reconnection.
  expect(mockOpened).toEqual(['native A.m3u8', 'native A.m3u8']);
  expect(surface()).toMatchObject({ reconnecting: true, paused: false });
  // Timed from the picture's start to its last movement.
  expect(info).toHaveBeenCalledWith('perf:live:stall 50000ms {"stalls":1,"failover":0}');
  await wait(2_000);
  await play();
  expect(surface().reconnecting).toBe(false);
  expect(info).toHaveBeenCalledWith('perf:live:stall-recovered 12000ms');
  expect(preferences.setLiveFormat).not.toHaveBeenCalledWith('source', 'ts');
  expect(preferences.setPlaybackEngine).not.toHaveBeenCalledWith('live', 'vlc');
  await screen.unmount();
});

it('forgets freezes older than three minutes', async () => {
  const screen = await render(<PlayerScreen />);
  await playThenFreeze(1);
  await wait(120_000);
  await playThenFreeze(1);
  await wait(120_000);
  // The first freeze is four minutes old: two in three minutes, the same address opens again.
  await playThenFreeze(1);
  expect(mockOpened.at(-1)).toBe('native A.m3u8');
  await playThenFreeze(1);
  expect(mockOpened.at(-1)).toBe('native A.ts');
  await screen.unmount();
});

it('hands a version that keeps freezing over to its next address, the other engine, then the next version', async () => {
  const screen = await render(<PlayerScreen />);
  await playThenFreeze(3);
  expect(mockOpened).toEqual(['native A.m3u8', 'native A.m3u8', 'native A.m3u8', 'native A.ts']);
  await playThenFreeze(3);
  expect(mockOpened.at(-1)).toBe('vlc A.ts');
  await playThenFreeze(3);
  // Version A is given up: its frozen player stays still until version B opens a second later.
  expect(surface()).toMatchObject({ engine: 'vlc', paused: true });
  await wait(1_000);
  expect(mockOpened.at(-1)).toBe('native B.m3u8');
  expect(surface()).toMatchObject({ paused: false, reconnecting: false });
  expect(LiveFailurePanel).not.toHaveBeenCalled();
  await screen.unmount();
});

it('tries each freezing version once, then keeps reopening the last one instead of going back', async () => {
  const screen = await render(<PlayerScreen />);
  await playThenFreeze(9);
  await wait(1_000);
  expect(mockOpened.at(-1)).toBe('native B.m3u8');
  await playThenFreeze(6);
  expect(mockOpened.at(-1)).toBe('vlc B.ts');
  const opened = mockOpened.length;
  // Nothing else to try: the same address opens again after each freeze, A never comes back.
  await playThenFreeze(6);
  await wait(5_000);
  expect(mockOpened.slice(opened)).toEqual(Array(6).fill('vlc B.ts'));
  expect(surface().paused).toBe(false);
  expect(LiveFailurePanel).not.toHaveBeenCalled();
  await screen.unmount();
});

it('gives the versions another chance once one played for a while before it failed', async () => {
  const screen = await render(<PlayerScreen />);
  // A never plays: B takes over.
  for (let failure = 0; failure < 3; failure++) await act(async () => surface().onEngineFailure());
  await wait(1_000);
  expect(mockOpened.at(-1)).toBe('native B.m3u8');
  // B plays for four minutes, then fails everywhere: A is tried again.
  await play();
  await wait(240_000);
  for (let failure = 0; failure < 3; failure++) await act(async () => surface().onEngineFailure());
  await wait(1_000);
  expect(mockOpened.at(-1)).toBe('native A.m3u8');
  // A fails at once again: both versions failed since one last played for a while, the failure shows.
  for (let failure = 0; failure < 3; failure++) await act(async () => surface().onEngineFailure());
  await wait(1_000);
  expect(LiveFailurePanel).toHaveBeenCalled();
  await screen.unmount();
});

it('keeps a failure it already counted while the failure shows, however long it shows', async () => {
  const screen = await render(<PlayerScreen />);
  for (let failure = 0; failure < 3; failure++) await act(async () => surface().onEngineFailure());
  await wait(1_000);
  await play();
  await wait(60_000);
  for (let failure = 0; failure < 3; failure++) await act(async () => surface().onEngineFailure());
  await wait(1_000);
  expect(LiveFailurePanel).toHaveBeenCalled();
  const opened = mockOpened.length;
  // Minutes later the screen changes while the failure shows (here, the favorite): A is not reopened.
  await wait(240_000);
  await act(async () => layout().onFavorite());
  await wait(2_000);
  expect(mockOpened).toHaveLength(opened);
  await screen.unmount();
});

it('opens the same address again at the live edge when the viewer comes back after a long time away', async () => {
  const screen = await render(<PlayerScreen />);
  await play();
  jest.mocked(preferences.setLiveFormat).mockClear();
  await act(async () => surface().onReopen());
  expect(mockOpened).toEqual(['native A.m3u8', 'native A.m3u8']);
  expect(surface()).toMatchObject({ paused: false, reconnecting: false });
  await play();
  expect(preferences.setLiveFormat).not.toHaveBeenCalledWith('source', 'ts');
  expect(info).not.toHaveBeenCalledWith(expect.stringMatching(/^perf:live:stall/));
  await screen.unmount();
});

it('shows a pause the system made as a pause, behind live', async () => {
  const screen = await render(<PlayerScreen />);
  await play();
  await act(async () => surface().onSystemPause());
  expect(surface().paused).toBe(true);
  expect(layout()).toMatchObject({ paused: true, behindLive: true });
  await act(async () => layout().onLive!());
  expect(surface().paused).toBe(false);
  expect(layout().behindLive).toBe(false);
  await screen.unmount();
});
