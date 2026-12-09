import { act, fireEvent, render } from '@testing-library/react-native';
import { AccountScreen } from '../screens/AccountScreen';
import { initializeAppLanguage, setAppLanguage } from '../i18n';
import { configuredSubscriptionClient } from '../services/subscriptionClient';
import { getOrCreateDeviceIdentity, loadAccountSession } from '../storage/accountVault';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
jest.mock('expo-router', () => ({ useFocusEffect: (callback: () => void) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('react').useEffect(callback, [callback]);
} }));
jest.mock('../services/subscriptionClient', () => ({ configuredSubscriptionClient: jest.fn() }));
jest.mock('../storage/accountVault', () => ({ clearAccountSession: jest.fn(), getOrCreateDeviceIdentity: jest.fn(), loadAccountSession: jest.fn() }));
beforeEach(() => {
  jest.clearAllMocks();
  initializeAppLanguage('fr');
  jest.mocked(configuredSubscriptionClient).mockReturnValue(null);
  jest.mocked(loadAccountSession).mockResolvedValue(null);
  jest.mocked(getOrCreateDeviceIdentity).mockResolvedValue({ installationId: 'device_123456789', createdAt: '2026-01-01T00:00:00Z' });
});
afterEach(() => initializeAppLanguage('fr'));

it.each(['fr', 'en'] as const)('does not advertise non-existent purchases, cloud sync or ads in local mode (%s)', async (language) => {
  initializeAppLanguage(language);
  const view = await render(<AccountScreen />);
  expect(view.getByText(language === 'fr' ? 'Mode local' : 'Local mode')).toBeTruthy();
  expect(view.queryByText(/19[,.]99|34[,.]99|29[,.]99|AVEC PUB|WITH ADS|cloud incluse|Cloud sync included/)).toBeNull();
  await view.unmount();
});

it('recovers from SecureStore rejection without an unhandled promise or exposing sensitive errors', async () => {
  jest.mocked(loadAccountSession).mockRejectedValueOnce(new Error('https://example.test?password=secret'));
  const view = await render(<AccountScreen />);
  expect(view.queryByText(/https:|password=|secret/)).toBeNull();
  await fireEvent.press(view.getByLabelText('Réessayer'));
  expect(view.queryByLabelText('Réessayer')).toBeNull();
  expect(view.getByText('Mode local')).toBeTruthy();
  await view.unmount();
});

it('ignores an old load after a language change and cancels the focused request on unmount', async () => {
  let release: (value: null) => void = () => {};
  jest.mocked(loadAccountSession).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  const view = await render(<AccountScreen />);
  await act(async () => { setAppLanguage('en'); });
  expect(view.getByText('Local mode')).toBeTruthy();
  await act(async () => { release(null); });
  expect(view.getByText('Local mode')).toBeTruthy();
  await view.unmount();
});
