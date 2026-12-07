import { render } from '@testing-library/react-native';
import { ConnectionSteps } from '../screens/AddPlaylistScreen';
import { initializeAppLanguage } from '../i18n';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));

describe('a first connection', () => {
  beforeEach(() => initializeAppLanguage('fr'));

  it('shows numbered steps, then how many channels came while they are saved', async () => {
    const view = await render(<ConnectionSteps progress={{ stage: 'connecting', channels: 0, movies: 0, series: 0 }} />);
    expect(view.getByText('Étape 1 sur 3')).toBeTruthy();
    expect(view.getByText('1. Connexion au fournisseur…')).toBeTruthy();
    expect(view.getByText('3. Enregistrement des chaînes')).toBeTruthy();
    await view.rerender(<ConnectionSteps progress={{ stage: 'live', channels: 0, movies: 0, series: 0 }} />);
    expect(view.getByText('Étape 2 sur 3')).toBeTruthy();
    expect(view.getByText('2. Téléchargement de la liste des chaînes…')).toBeTruthy();
    await view.rerender(<ConnectionSteps progress={{ stage: 'live-saving', channels: 44902, movies: 0, series: 0 }} />);
    expect(view.getByText('Étape 3 sur 3')).toBeTruthy();
    expect(view.getByText(/^3\. Enregistrement de 44\s902 chaînes…$/)).toBeTruthy();
    await view.unmount();
  });
});
