import { act, render } from '@testing-library/react-native';
import { HomeScreen } from '../screens/HomeScreen';
import { initializeAppLanguage } from '../i18n';
import type { LiveStation } from '../services/liveCatalog';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('@react-native-community/netinfo', () => ({ useNetInfo: () => ({ type: 'wifi', isConnected: true, isInternetReachable: true, details: null }) }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
// A focus effect runs again on each return to the screen: `refocus()` stands for coming back to the home.
jest.mock('expo-router', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react') as typeof import('react');
  const screens = new Set<() => void>();
  return {
    useRouter: () => ({ push: jest.fn(), navigate: jest.fn() }),
    useFocusEffect: (callback: () => void | (() => void)) => {
      const [focus, setFocus] = React.useState(0);
      React.useEffect(() => {
        const again = () => setFocus((value) => value + 1);
        screens.add(again);
        return () => { screens.delete(again); };
      }, []);
      React.useEffect(callback, [callback, focus]);
    },
    refocus: () => { for (const again of screens) again(); },
  };
});

const mockCalls = { featured: 0, suggestions: 0, standIn: 0, onAir: 0, resume: 0 };
const mockState = { clock: 1, watched: null as string | null, favorites: '' };

const tf1 = { id: 'tf1', name: 'TF1', sortKey: 'tf1', theme: 'general', country: 'FR', logoUrl: null, isFavorite: false,
  variants: [{ id: 'v-tf1', name: 'TF1', playlistId: 'p', tvgId: 'tf1.fr', tvgName: null, language: 'fr' }] } as unknown as LiveStation;
// The catalog kept in memory: the same object at every read, as within a session.
const mockCatalogs = { memory: { stations: [tf1], sources: [], streamCount: 1 } };

jest.mock('../repositories/DiscoveryRepository', () => ({
  DiscoveryRepository: jest.fn().mockImplementation(() => ({
    featured: async () => { mockCalls.featured++; return []; },
    channelsInProviderOrder: async () => { mockCalls.standIn++; return []; },
    liveNow: async () => [],
    rankedMovies: async () => [], rankedSeries: async () => [], recommendedMovies: async () => [], recommendedSeries: async () => [],
    moviesByIdentity: async () => new Map(),
  })),
}));
jest.mock('../repositories/RecommendationRepository', () => ({
  recommendationRepository: {
    state: async () => ({ ...mockState }),
    home: async () => { mockCalls.suggestions++; return { movies: [], series: [], because: null }; },
    sagas: async () => [],
  },
}));
jest.mock('../repositories/LiveCatalogRepository', () => ({
  homeSnapshotKey: () => null,
  staleLiveCatalog: () => mockCatalogs.memory,
  LiveCatalogRepository: jest.fn().mockImplementation(() => ({
    stale: async () => null,
    load: async () => mockCatalogs.memory,
    activity: async (catalog: unknown) => catalog,
  })),
}));
jest.mock('../repositories/LiveProgrammeRepository', () => ({
  guideOnAir: async () => { mockCalls.onAir++; return new Map(); },
  guideBetween: async () => new Map(),
}));
jest.mock('../repositories/SQLitePlaylistRepository', () => ({
  SQLitePlaylistRepository: jest.fn().mockImplementation(() => ({ list: async () => [] })),
}));
jest.mock('../repositories/WatchProgressRepository', () => ({
  WatchProgressRepository: jest.fn().mockImplementation(() => ({ continueWatching: async () => { mockCalls.resume++; return []; } })),
}));
jest.mock('../services/sportEvents', () => ({
  ...jest.requireActual('../services/sportEvents'),
  sportEventStationsInSlices: async () => [],
}));

const refocus = () => (jest.requireMock('expo-router') as { refocus: () => void }).refocus();
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

describe('a return to the home', () => {
  beforeEach(() => {
    initializeAppLanguage('fr');
    Object.assign(mockCalls, { featured: 0, suggestions: 0, standIn: 0, onAir: 0, resume: 0 });
    Object.assign(mockState, { clock: 1, watched: null, favorites: '' });
  });

  it('reads again only what changed: the titles in progress always, the rest when its source moved', async () => {
    const view = await render(<HomeScreen />);
    await settle();
    expect(mockCalls).toMatchObject({ featured: 2, suggestions: 1, onAir: 1, resume: 1 });
    // The channel catalog is there: the channels of the imported table are not read in its place.
    expect(mockCalls.standIn).toBe(0);

    // Back from another screen a moment later: nothing changed but the titles in progress.
    await act(async () => { refocus(); });
    await settle();
    expect(mockCalls).toMatchObject({ featured: 2, suggestions: 1, onAir: 1, resume: 2 });

    // After a film: the history moved, the suggestions are read again, the latest titles are not.
    mockState.watched = '2026-12-07T20:00:00Z:1';
    await act(async () => { refocus(); });
    await settle();
    expect(mockCalls).toMatchObject({ featured: 2, suggestions: 2, resume: 3 });

    // A new ranking of the catalog: every row is read again.
    mockState.clock = 2;
    await act(async () => { refocus(); });
    await settle();
    expect(mockCalls).toMatchObject({ featured: 4, suggestions: 3 });
    await view.unmount();
  });
});
