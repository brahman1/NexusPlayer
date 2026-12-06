import { act, fireEvent, render } from '@testing-library/react-native';
import { LiveFilterSheet, LiveStationSheet } from '../components/LiveCatalogUI';
import { LiveChannelEditor } from '../components/LiveChannelEditor';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';
import { initializeAppLanguage } from '../i18n';
import { buildLiveCatalog, liveFacets, type LiveRecord } from '../services/liveCatalog';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-safe-area-context', () => ({ ...jest.requireActual('react-native-safe-area-context'), SafeAreaView: jest.requireActual('react-native').View }));
jest.mock('../repositories/EpgRepository', () => ({ EpgRepository: jest.fn().mockImplementation(() => ({ nowNext: jest.fn().mockResolvedValue([]) })) }));

const base: LiveRecord = { id: 'fr', name: 'FR | BEIN SPORTS 1 HD', playlistId: 'source', categoryName: 'FR | SPORT', sourceName: 'Source',
  logoUrl: null, country: null, language: null, tvgId: null, tvgName: null, isFavorite: false, lastWatchedAt: null };
const catalog = buildLiveCatalog([base, { ...base, id: 'ar', name: 'FR | BEIN SPORTS 1 AR FHD' }]);

afterEach(() => initializeAppLanguage('fr'));

it('lets a French user select the Arabic FHD stream from a grouped station', async () => {
  initializeAppLanguage('fr');
  const onPlay = jest.fn();
  const screen = await render(<LiveStationSheet station={catalog[0]!} preferredLanguages={['fr']} onPlay={onPlay} onFavorite={jest.fn().mockResolvedValue(undefined)} onClose={jest.fn()} />);
  await act(async () => { fireEvent.press(screen.getByText('Arabe')); });
  await act(async () => { fireEvent.press(screen.getByText('FHD')); });
  await act(async () => { fireEvent.press(screen.getByLabelText('Lire beIN Sports 1, Arabe, FHD, Source')); });
  expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({ id: 'ar', quality: 'fhd', language: 'ar' }));
  expect(screen.queryByLabelText('Lire beIN Sports 1, Français, HD, Source')).toBeNull();
}, 15000);

it('applies the language filter in the English interface', async () => {
  initializeAppLanguage('en');
  const onChange = jest.fn();
  const screen = await render(<LiveFilterSheet initialSection="languages" facets={liveFacets(catalog)} filters={{ network: 'beIN Sports' }} sourceNames={new Map([['source', 'Source']])} onChange={onChange} onClose={jest.fn()} />);
  expect(screen.getByText('Find your channel')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('Arabic')); });
  await act(async () => { fireEvent.press(screen.getByText('Show channels')); });
  expect(onChange).toHaveBeenCalledWith({ network: 'beIN Sports', language: 'ar' });
});

it.each(['fr', 'en'] as const)('offers only available Sport languages in %s, and saves a personal name', async language => {
  initializeAppLanguage(language);
  const mixed = buildLiveCatalog([base, { ...base, id: 'news', name: 'LCI EN HD' }]);
  const view = await render(<LiveFilterSheet stations={mixed} facets={liveFacets(mixed)} filters={{ theme: 'sports' }} initialSection="languages" sourceNames={new Map()} onChange={jest.fn()} onClose={jest.fn()} />);
  expect(view.queryByText(language === 'fr' ? 'Anglais' : 'English')).toBeNull();
  expect(view.getByText(language === 'fr' ? 'Français' : 'French')).toBeTruthy();
  await view.unmount();
  const onSaved = jest.fn();
  const editor = await render(<LiveChannelEditor station={mixed[0]!} onClose={jest.fn()} onSaved={onSaved} />);
  await act(async () => { fireEvent.changeText(editor.getByLabelText(language === 'fr' ? 'Nom affiché' : 'Display name'), 'My personal channel'); });
  await act(async () => { fireEvent.press(editor.getByText(language === 'fr' ? 'Enregistrer' : 'Save')); });
  expect(onSaved).toHaveBeenCalledTimes(1);
  const corrected = buildLiveCatalog([base], liveCatalogPreferences.read());
  expect(corrected[0]!.name).toBe('My personal channel');
  liveCatalogPreferences.save([base], null);
}, 15000);
