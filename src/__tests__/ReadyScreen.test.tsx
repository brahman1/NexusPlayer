import { fireEvent, render } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { MediaChoiceOptions } from '../components/MediaChoice';
import { HomeMediaCard } from '../components/MediaPending';
import { initializeAppLanguage } from '../i18n';
import { ReadyScreen } from '../screens/ReadyScreen';
import { chooseXtreamMedia } from '../services/xtreamMedia';
import { mediaPlan } from '../storage/mediaPlan';
import { colors } from '../theme/tokens';

const mockReplace = jest.fn();
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
const mockRouter = { push: jest.fn(), replace: (...args: unknown[]) => mockReplace(...args) };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => ({ playlist: 'p' }) }));
jest.mock('../components/Screen', () => ({ Screen: jest.requireActual('react-native').View }));
jest.mock('../services/xtreamMedia', () => ({ ...jest.requireActual('../services/xtreamMedia'), chooseXtreamMedia: jest.fn() }));
jest.mock('../repositories/SQLitePlaylistRepository', () => ({
  SQLitePlaylistRepository: class { async list() { return [{ id: 'p', name: 'Source', sourceKind: 'xtream', channelCount: 44899 }]; } },
}));

const setTV = (value: boolean) => Object.defineProperty(Platform, 'isTV', { configurable: true, get: () => value });
beforeEach(() => { initializeAppLanguage('fr'); jest.clearAllMocks(); mediaPlan.set('p', 'ask'); });
afterEach(() => { setTV(false); mediaPlan.remove('p'); });

describe('« C’est prêt » and the question on films and series', () => {
  it('advises « tonight » on a phone and « now » on a TV, in amber with the focus', async () => {
    const phone = await render(<MediaChoiceOptions onChoose={jest.fn()} />);
    expect(phone.getByTestId('media-choice-tonight').props.accessibilityLabel).toMatch(/Conseillé sur téléphone/);
    expect(phone.getByTestId('media-choice-now').props.accessibilityLabel).not.toMatch(/Conseillé/);
    await phone.unmount();
    setTV(true);
    const tv = await render(<MediaChoiceOptions onChoose={jest.fn()} />);
    expect(tv.getByTestId('media-choice-now').props.accessibilityLabel).toMatch(/Conseillé sur une TV/);
    await tv.unmount();
  });

  it('keeps the advised answer amber once it has the focus, so its dark text stays readable', async () => {
    setTV(true);
    const view = await render(<MediaChoiceOptions onChoose={jest.fn()} />);
    await fireEvent(view.getByTestId('media-choice-now'), 'focus');
    expect(StyleSheet.flatten(view.getByTestId('media-choice-now').props.style).backgroundColor).toBe(colors.accent);
    await fireEvent(view.getByTestId('media-choice-tonight'), 'focus');
    expect(StyleSheet.flatten(view.getByTestId('media-choice-tonight').props.style).backgroundColor).toBe(colors.surfaceRaised);
    await view.unmount();
  });

  it('asks at the first install, then « only live TV » keeps films and series off and opens live TV', async () => {
    const view = await render(<ReadyScreen />);
    expect(await view.findByText(/44\s899 chaînes classées et cherchables/)).toBeTruthy();
    await fireEvent.press(view.getByTestId('media-choice-off'));
    expect(chooseXtreamMedia).toHaveBeenCalledWith('p', 'off');
    expect(mockReplace).toHaveBeenCalledWith('/(tabs)/live');
    await view.unmount();
  });

  it('offers films and series again a week after « only live TV », once', async () => {
    mediaPlan.set('p', 'off', Date.now() - 8 * 24 * 3600 * 1000);
    const view = await render(<HomeMediaCard />);
    expect(await view.findByText('Envie de films et séries ?')).toBeTruthy();
    await fireEvent.press(view.getByTestId('home-media-reminder-close'));
    expect(view.queryByText('Envie de films et séries ?')).toBeNull();
    expect(mediaPlan.get('p')?.remindedAt).not.toBeNull();
    await view.unmount();
    const again = await render(<HomeMediaCard />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(again.queryByText('Envie de films et séries ?')).toBeNull();
    await again.unmount();
  });
});
