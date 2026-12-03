import { fireEvent, render } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { LegalScreen } from '../screens/LegalScreen';
import { initializeAppLanguage } from '../i18n';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
beforeEach(() => initializeAppLanguage('fr'));
afterEach(() => { initializeAppLanguage('fr'); jest.restoreAllMocks(); });

it.each(['fr', 'en'] as const)('shows offline notices and real support without private website links (%s)', async (language) => {
  initializeAppLanguage(language);
  const view = await render(<LegalScreen />);
  expect(view.getByText('Brainfor · France')).toBeTruthy();
  expect(view.getByText('contact@brainfor.net')).toBeTruthy();
  expect(view.queryByText(/Politique complète en ligne|Full online privacy policy/)).toBeNull();
  expect(view.queryByText(/Conditions complètes en ligne|Full online terms/)).toBeNull();
  expect(view.getByText(language === 'fr' ? 'Confidentialité' : 'Privacy')).toBeTruthy();
  await view.unmount();
});

it('does not crash when a TV cannot open an email client', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('No intent handler'));
  const view = await render(<LegalScreen />);
  await fireEvent.press(view.getByLabelText('Contacter l’assistance'));
  expect(open).toHaveBeenCalledWith('mailto:contact@brainfor.net');
  expect(view.getByText('Lien indisponible sur cet appareil')).toBeTruthy();
  expect(view.queryByText(/No intent handler/)).toBeNull();
  await view.unmount();
});
