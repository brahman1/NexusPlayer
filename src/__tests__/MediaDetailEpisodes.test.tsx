import { act, fireEvent, render } from '@testing-library/react-native';
import { MediaDetailScreen } from '../screens/MediaDetailScreen';
import { syncXtreamSeriesEpisodes } from '../services/xtreamImportService';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { focusMemory } from '../navigation/focusMemory';
import { initializeAppLanguage } from '../i18n';

// A series page as a viewer opens it: the series is known at once, its episodes may have to be downloaded.
let mockId = 'casa';
const mockEpisodes = jest.fn();
const mockReplace = jest.fn();
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('expo-router', () => ({ Stack: { Screen: () => null }, useLocalSearchParams: () => ({ kind: 'series', id: mockId }), useRouter: () => ({ push: jest.fn(), replace: mockReplace }) }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
jest.mock('../components/MediaOrganization', () => ({ MediaOrganization: () => null }));
jest.mock('../repositories/DiscoveryRepository', () => ({ DiscoveryRepository: jest.fn().mockImplementation(() => ({
  seriesById: async (id: string) => ({ id, name: `Série ${id}`, playlistId: 'source', isFavorite: false, plot: id === 'casa-fr' ? 'Un braquage hors normes.' : id === 'casa-en' ? 'An unusual heist.' : null }),
  episodes: (...args: unknown[]) => mockEpisodes(...args),
  episodeById: async () => null,
})) }));
jest.mock('../repositories/WatchProgressRepository', () => ({ WatchProgressRepository: jest.fn().mockImplementation(() => ({ resumeEpisodeForSeries: async () => null })) }));
jest.mock('../repositories/RecommendationRepository', () => ({ recommendationRepository: { similar: async () => [] } }));
jest.mock('../services/xtreamImportService', () => ({ syncXtreamSeriesEpisodes: jest.fn(), syncXtreamMovieDetails: jest.fn(), prefetchXtreamMedia: jest.fn() }));
jest.mock('../repositories/AggregationRepository', () => ({ aggregationRepository: {
  presentation: async () => null, sources: jest.fn(async () => []), enrich: async () => ({ status: 'skipped' }), ensure: jest.fn(() => new Promise(() => {})),
} }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));

const row = (id: string, episode: number) => ({ id, season_number: 1, episode_number: episode, name: `Épisode ${episode}`, duration_seconds: 3000 });
function deferred<T>() { let resolve: (value: T) => void = () => {}; let reject: (error: Error) => void = () => {}; const promise = new Promise<T>((ok, ko) => { resolve = ok; reject = ko; }); return { promise, resolve, reject }; }
beforeEach(() => { jest.clearAllMocks(); mockId = 'casa'; });

it('shows a series never opened before at once, then its episodes as soon as they are downloaded', async () => {
  const download = deferred<number>();
  jest.mocked(syncXtreamSeriesEpisodes).mockReturnValue(download.promise);
  mockEpisodes.mockResolvedValueOnce([]).mockResolvedValue([row('e1', 1), row('e2', 2)]);
  const screen = await render(<MediaDetailScreen />);
  await act(async () => {});
  // The page is there while the episodes download: title, list button, a loading line in place of the episodes.
  expect(screen.getByText('Série casa')).toBeTruthy();
  expect(screen.getByText('Chargement des épisodes…')).toBeTruthy();
  expect(screen.queryByText('Épisodes indisponibles')).toBeNull();
  await act(async () => { download.resolve(2); });
  expect(screen.getByText('Épisode 1')).toBeTruthy();
  expect(screen.getByText('Regarder l’épisode 1')).toBeTruthy();
  // Read as soon as written: the catalog's classification is never waited for.
  expect(aggregationRepository.ensure).not.toHaveBeenCalled();
  await screen.unmount();
});

it('offers to try again when the source does not answer, instead of a page that never ends', async () => {
  jest.mocked(syncXtreamSeriesEpisodes).mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValue(1);
  mockEpisodes.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValue([row('e1', 1)]);
  const screen = await render(<MediaDetailScreen />);
  await act(async () => {});
  expect(screen.getByText('Épisodes non chargés')).toBeTruthy();
  expect(screen.getByText('Série casa')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Réessayer')); });
  expect(screen.getByText('Épisode 1')).toBeTruthy();
  expect(screen.queryByText('Épisodes non chargés')).toBeNull();
  await screen.unmount();
});

it('never shows the episodes of the version left while those of the version chosen load', async () => {
  mockEpisodes.mockResolvedValueOnce([row('vo1', 1)]);
  const screen = await render(<MediaDetailScreen />);
  await act(async () => {});
  expect(screen.getByText('Épisode 1')).toBeTruthy();
  const french = deferred<ReturnType<typeof row>[]>();
  mockEpisodes.mockReturnValueOnce(french.promise);
  mockId = 'casa-fr';
  await act(async () => { screen.rerender(<MediaDetailScreen />); });
  expect(screen.getByText('Série casa-fr')).toBeTruthy();
  expect(screen.queryByText('Épisode 1')).toBeNull();
  expect(screen.getByText('Chargement des épisodes…')).toBeTruthy();
  await act(async () => { french.resolve([row('fr1', 1), row('fr2', 2)]); });
  expect(screen.getByText('Épisode 2')).toBeTruthy();
  await screen.unmount();
});

it('offers a version that has episodes when the one opened lists none', async () => {
  const copy = (legacyId: string, language: string | null) => ({ id: `s:${legacyId}`, canonicalId: 'casa', playlistId: 'source', legacyKind: 'series', legacyId, sourceName: 'Mon abonnement', language, quality: null });
  jest.mocked(aggregationRepository.sources).mockResolvedValue([copy('casa', null), copy('casa-fr', 'fr')] as never);
  const downloaded = new Set<string>();
  jest.mocked(syncXtreamSeriesEpisodes).mockImplementation(async (id) => { downloaded.add(id); return id === 'casa-fr' ? 2 : 0; });
  mockEpisodes.mockImplementation(async (id: string) => id === 'casa-fr' && downloaded.has(id) ? [row('fr1', 1), row('fr2', 2)] : []);
  const screen = await render(<MediaDetailScreen />);
  await act(async () => {});
  expect(screen.getByText('Aucun épisode dans cette version')).toBeTruthy();
  expect(screen.getByText(/La version Français en propose 2/)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Voir la version Français')); });
  expect(mockReplace).toHaveBeenCalledWith({ pathname: '/media/[kind]/[id]', params: { kind: 'series', id: 'casa-fr' } });
  await screen.unmount();
});

it('says so plainly when no other version lists episodes either', async () => {
  jest.mocked(syncXtreamSeriesEpisodes).mockResolvedValue(0);
  mockEpisodes.mockResolvedValue([]);
  const screen = await render(<MediaDetailScreen />);
  await act(async () => {});
  expect(screen.getByText('Épisodes indisponibles')).toBeTruthy();
  expect(screen.queryByText(/Voir la version/)).toBeNull();
  await screen.unmount();
});

it('opens a series anew at its top, not on the card focused at the last visit', async () => {
  mockEpisodes.mockResolvedValue([row('e1', 1)]);
  // Left last time on a similar title, at the bottom of the page.
  focusMemory.remember('/media/series/casa', 'similar:other');
  focusMemory.remember('/media/series/other', 'similar:casa');
  const screen = await render(<MediaDetailScreen />);
  await act(async () => {});
  expect(focusMemory.recall('/media/series/casa')).toBeUndefined();
  // Another fiche still open below keeps its place.
  expect(focusMemory.recall('/media/series/other')).toBe('similar:casa');
  await screen.unmount();
});

it('shows the summary of the copy in the viewer language when the copy opened is in another one', async () => {
  initializeAppLanguage('fr');
  mockId = 'casa-en';
  mockEpisodes.mockResolvedValue([row('e1', 1)]);
  jest.mocked(aggregationRepository.sources).mockResolvedValue([
    { id: 's1', canonicalId: 'c', playlistId: 'source', legacyKind: 'series', legacyId: 'casa-en', sourceName: 'Mon abonnement', language: 'en', quality: null },
    { id: 's2', canonicalId: 'c', playlistId: 'source', legacyKind: 'series', legacyId: 'casa-fr', sourceName: 'Mon abonnement', language: 'fr', quality: null },
  ] as never);
  const screen = await render(<MediaDetailScreen />);
  await act(async () => {});
  await act(async () => {});
  expect(screen.getByText('Un braquage hors normes.')).toBeTruthy();
  expect(screen.queryByText('An unusual heist.')).toBeNull();
  await screen.unmount();
});
