import { act, fireEvent, render } from '@testing-library/react-native';
import { WelcomeWorldScreen } from '../screens/WelcomeWorldScreen';
import { initializeAppLanguage } from '../i18n';
import { catalogOrganizing } from '../services/catalogOrganizing';
import { importActivity } from '../services/importActivity';
import { experience } from '../storage/experience';
import * as presentation from '../services/channelPresentation';

const mockReplace = jest.fn();
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: mockReplace, push: jest.fn() }) }));
jest.mock('../repositories/LiveCatalogRepository', () => ({ LiveCatalogRepository: jest.fn().mockImplementation(() => ({ load: async () => null })) }));
jest.mock('../repositories/ContentPreferencesRepository', () => ({ ContentPreferencesRepository: jest.fn().mockImplementation(() => ({
  languages: async () => [{ code: 'fr', count: 900 }], countries: async () => [{ code: 'FR', count: 800 }],
})) }));

describe('Mon univers', () => {
  beforeEach(() => { initializeAppLanguage('fr'); mockReplace.mockClear(); catalogOrganizing.set(false); jest.spyOn(presentation, 'deviceCountry').mockReturnValue('FR'); });
  afterEach(() => jest.restoreAllMocks());

  it('keeps nothing of a question skipped, and starts without interests when the last one is skipped', async () => {
    const view = await render(<WelcomeWorldScreen />);
    await act(async () => {});
    await fireEvent.press(view.getByText('Passer cette question'));
    await fireEvent.press(view.getByText('Continuer'));
    await fireEvent.press(view.getByText('Commencer sans centres d’intérêt'));
    expect(experience.get()).toMatchObject({ liveLanguages: [], countries: ['FR'], themes: [], completed: true });
    expect(mockReplace).toHaveBeenCalledWith('/(tabs)');
    await view.unmount();
  });

  it('suggests the device country, not the app language: a French-speaking Belgian gets Belgium', async () => {
    jest.spyOn(presentation, 'deviceCountry').mockReturnValue('BE');
    experience.set({ ...experience.get(), countries: [] });
    const view = await render(<WelcomeWorldScreen />);
    await act(async () => {});
    await fireEvent.press(view.getByText('Passer cette question'));
    await fireEvent.press(view.getByText('Continuer'));
    await fireEvent.press(view.getByText('Commencer sans centres d’intérêt'));
    expect(experience.get().countries).toEqual(['BE']);
    await view.unmount();
  });

  it('opens on the channels while films and series still arrive', async () => {
    importActivity.set({ stage: 'movies', channels: 900, movies: 0, series: 0 });
    const view = await render(<WelcomeWorldScreen />);
    await act(async () => {});
    for (const label of ['Passer cette question', 'Passer cette question']) await fireEvent.press(view.getByText(label));
    await fireEvent.press(view.getByText('Commencer sans centres d’intérêt'));
    expect(mockReplace).toHaveBeenCalledWith('/(tabs)/live');
    importActivity.set(null);
    await view.unmount();
  });

  it('says films and series are still being sorted once their import is over', async () => {
    const view = await render(<WelcomeWorldScreen />);
    await act(async () => {});
    expect(view.queryByText('Films et séries en cours de classement…')).toBeNull();
    await act(async () => { catalogOrganizing.set(true); });
    expect(view.getByText('Films et séries en cours de classement…')).toBeTruthy();
    await view.unmount();
  });
});
