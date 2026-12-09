import { act, render } from '@testing-library/react-native';
import { NativeLiveSurface } from '../components/LivePlaybackSurface';
import { LiveWatchLayout } from '../components/LiveWatchLayout';
import { PlayerScreen } from '../screens/PlayerScreen';
import { SQLiteChannelRepository } from '../repositories/SQLiteChannelRepository';

import type { LiveStation } from '../services/liveCatalog';

const mockBack = jest.fn();
const mockFamilySheet = jest.fn((_props: Record<string, unknown>) => null);
const variant = (id: string, language: string) => ({ id, playlistId: 'source', sourceName: '', categoryName: '', name: `${language.toUpperCase()}: BEIN SPORTS 1`, tvgId: null, tvgName: null, logoUrl: null, country: null, language, isFavorite: false, lastWatchedAt: null, quality: 'hd', distinctEdition: false });
const station = (language: string, id: string): LiveStation => ({ id: JSON.stringify(['source:source', 'beinsports1', language, null, null, ['source', 'Sports']]), name: 'beIN Sports 1', network: null, theme: 'sports', country: null, logoUrl: null, searchText: '', sortKey: '', isFavorite: false, lastWatchedAt: null, variants: [variant(id, language)] } as unknown as LiveStation);
const mockStations = [station('fr', 'one'), station('ar', 'two')];
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../hooks/useViewingConnection', () => ({ useViewingConnection: () => ({ mode: 'auto', offline: false }) }));
jest.mock('../storage/experience', () => ({ experience: { get: () => ({ dataMode: 'auto' }), record: jest.fn() } }));

jest.mock('expo-router', () => ({ Stack: { Screen: () => null }, useLocalSearchParams: () => ({ channelId: 'one' }), useRouter: () => ({ canGoBack: () => true, back: mockBack, replace: jest.fn() }) }));
jest.mock('expo-screen-orientation', () => ({ getOrientationLockAsync: jest.fn().mockResolvedValue(2), lockAsync: jest.fn().mockResolvedValue(undefined), OrientationLock: { PORTRAIT_UP: 2, LANDSCAPE: 1 } }));
jest.mock('../components/LivePlaybackSurface', () => ({ NativeLiveSurface: jest.fn(() => null), VlcLiveSurface: jest.fn(() => null) }));
jest.mock('../components/LiveWatchLayout', () => ({ LiveWatchLayout: jest.fn((props) => jest.requireActual('react').createElement(jest.requireActual('react-native').View, null, props.children)) }));
jest.mock('../components/LiveCatalogUI', () => ({ LiveStationSheet: () => null, LiveFamilySheet: (props: Record<string, unknown>) => mockFamilySheet(props) }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
jest.mock('../repositories/LiveCatalogRepository', () => ({ staleLiveCatalog: () => ({ stations: mockStations }), LiveCatalogRepository: jest.fn().mockImplementation(() => ({ load: jest.fn(() => new Promise(() => undefined)) })) }));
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
  jest.mocked(SQLiteChannelRepository.prototype.findById).mockImplementation(async (id: string) => ({ ...variant(id, id === 'one' ? 'fr' : 'ar'), displayName: 'beIN Sports 1', categoryId: null, streamUrl: `https://example.test/${id}.m3u8` }) as never);
  jest.mocked(SQLiteChannelRepository.prototype.findAdjacent).mockResolvedValue(null);
  jest.mocked(SQLiteChannelRepository.prototype.listByPlaylist).mockResolvedValue([]);
  jest.mocked(SQLiteChannelRepository.prototype.markWatched).mockResolvedValue(undefined);
});

it('names the language watched and changes it without leaving the player', async () => {
  const screen = await render(<PlayerScreen />);
  expect(layout().displayTitle).toBe('beIN Sports 1 · FR');
  expect(layout().languages?.label).toBe('FR');
  await act(async () => { layout().languages!.onPress(); });
  const props = mockFamilySheet.mock.calls.at(-1)![0] as { family: { members: LiveStation[] }; onPlay: (station: LiveStation) => void };
  expect(props.family.members.map((member) => member.variants[0]!.language)).toEqual(['fr', 'ar']);
  await act(async () => { props.onPlay(mockStations[1]!); });
  // The Arabic version plays in the same player: no way mockBack to the list.
  expect(SQLiteChannelRepository.prototype.findById).toHaveBeenLastCalledWith('two');
  expect(native().channel.id).toBe('two');
  expect(layout().displayTitle).toBe('beIN Sports 1 · AR');
  expect(mockBack).not.toHaveBeenCalled();
  await screen.unmount();
});
