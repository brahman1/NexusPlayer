import { render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { LibraryScreen } from '../screens/LibraryScreen';
import { initializeAppLanguage } from '../i18n';
import type { Playlist } from '../types/domain';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
  useFocusEffect: (callback: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('react').useEffect(callback, [callback]);
  },
}));
const mockList = jest.fn<Promise<Playlist[]>, []>();
jest.mock('../repositories/SQLitePlaylistRepository', () => ({
  SQLitePlaylistRepository: jest.fn().mockImplementation(() => ({ list: () => mockList() })),
}));
jest.mock('../services/m3uImportService', () => ({ refreshM3uPlaylist: jest.fn() }));
jest.mock('../services/xtreamImportService', () => ({ refreshXtreamPlaylist: jest.fn(), removeXtreamCredentials: jest.fn() }));

const source = (id: string, name: string) => ({ id, name, sourceKind: 'xtream', channelCount: 10, endpoint: `http://127.0.0.1/${id}`,
  createdAt: '2026-12-04T00:00:00Z', lastSyncedAt: null, lastError: null }) as unknown as Playlist;

describe('Sources screen', () => {
  beforeEach(() => initializeAppLanguage('fr'));

  it('keeps every source and its manage button inside one scrollable area that fills the screen', async () => {
    mockList.mockResolvedValue([source('a', 'Source A'), source('b', 'Source B'), source('c', 'Source C')]);
    const view = await render(<LibraryScreen />);
    expect(await view.findByText('Source C')).toBeTruthy();

    // The list must take the room left by the header and scroll inside it. (A vertical FlatList is
    // wrapped on TV in a focus guide sized to its content: it overflows the screen and never scrolls.)
    const scrollOf = (name: string) => {
      let node = view.getByText(name).parent;
      while (node && node.type !== 'RCTScrollView') node = node.parent;
      return node;
    };
    const scroll = scrollOf('Source A');
    expect(scroll).toBeTruthy();
    expect(StyleSheet.flatten(scroll!.props.style)).toMatchObject({ flex: 1 });
    expect(scrollOf('Source B')).toBe(scroll);
    expect(scrollOf('Source C')).toBe(scroll);
    expect(view.getAllByText('Gérer')).toHaveLength(3);
    await view.unmount();
  });
});
