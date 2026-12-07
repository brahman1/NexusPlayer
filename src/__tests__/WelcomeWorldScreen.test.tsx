import { act, fireEvent, render } from '@testing-library/react-native';
import { WelcomeWorldScreen } from '../screens/WelcomeWorldScreen';
import { initializeAppLanguage } from '../i18n';
import { catalogOrganizing } from '../services/catalogOrganizing';
import { experience } from '../storage/experience';

const mockReplace = jest.fn();
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: mockReplace, push: jest.fn() }) }));
jest.mock('../repositories/LiveCatalogRepository', () => ({ LiveCatalogRepository: jest.fn().mockImplementation(() => ({ load: async () => null })) }));
jest.mock('../repositories/ContentPreferencesRepository', () => ({ ContentPreferencesRepository: jest.fn().mockImplementation(() => ({
  languages: async () => [{ code: 'fr', count: 900 }], countries: async () => [{ code: 'FR', count: 800 }],
})) }));

describe('Mon univers', () => {
  beforeEach(() => { initializeAppLanguage('fr'); mockReplace.mockClear(); catalogOrganizing.set(false); });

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

  it('says films and series are still being sorted once their import is over', async () => {
    const view = await render(<WelcomeWorldScreen />);
    await act(async () => {});
    expect(view.queryByText('Films et séries en cours de classement…')).toBeNull();
    await act(async () => { catalogOrganizing.set(true); });
    expect(view.getByText('Films et séries en cours de classement…')).toBeTruthy();
    await view.unmount();
  });
});
