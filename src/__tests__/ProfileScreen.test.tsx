import { fireEvent, render } from '@testing-library/react-native';
import { initializeAppLanguage } from '../i18n';
import { MoreScreen } from '../screens/MoreScreen';

const mockBack = jest.fn();
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ back: mockBack, canGoBack: () => true, navigate: jest.fn(), push: mockPush }) }));
jest.mock('../components/Screen', () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../hooks/useRailLayout', () => ({ useRailLayout: () => false }));

beforeAll(() => { initializeAppLanguage('fr'); });

it('opens from the Home avatar with a way back, and lists only what the tabs do not reach', async () => {
  const profile = await render(<MoreScreen />);
  expect(profile.getByRole('header').props.children).toBe('Profil');
  expect(profile.queryByText('Ma liste')).toBeNull();
  expect(profile.queryByText('Recherche')).toBeNull();
  fireEvent.press(profile.getByLabelText(/^Sources,/));
  expect(mockPush).toHaveBeenCalledWith('/(tabs)/library');
  fireEvent.press(profile.getByLabelText('Retour'));
  expect(mockBack).toHaveBeenCalled();
});
