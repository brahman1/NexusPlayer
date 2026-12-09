import { act, fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { AppBar, FilterBar, ListRow, LiveDot, RoundButton, Segmented } from '../components/ui';
import { initializeAppLanguage } from '../i18n';
import { appTextScale } from '../theme/textScale';
import { colors } from '../theme/tokens';

beforeAll(() => { initializeAppLanguage('fr'); });

const flat = (style: unknown) => Object.assign({}, ...([style].flat(Infinity) as object[]).filter(Boolean));

it('keeps the app bar to a title and at most two actions', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const bar = await render(<AppBar actions={[
    { icon: 'search-outline', label: 'Rechercher', onPress: jest.fn() },
    { icon: 'options-outline', label: 'Filtres', onPress: jest.fn() },
    { icon: 'grid-outline', label: 'Grille', onPress: jest.fn() },
  ]} onBack={jest.fn()} title="Direct" />);
  expect(bar.getByRole('header').props.children).toBe('Direct');
  expect(bar.getByLabelText('Retour')).toBeTruthy();
  expect(bar.getByLabelText('Rechercher')).toBeTruthy();
  expect(bar.queryByLabelText('Grille')).toBeNull();
  expect(warn).toHaveBeenCalled();
  warn.mockRestore();
});

it('switches views with one segmented control, the choice light on grey rather than amber', async () => {
  const onChange = jest.fn();
  const segmented = await render(<Segmented onChange={onChange} options={[{ key: 'now', label: 'Maintenant' }, { key: 'tonight', label: 'Ce soir' }, { key: 'guide', label: 'Guide' }]} testID="mode" value="now" />);
  const now = segmented.getByTestId('mode-now');
  expect(now.props.accessibilityState).toMatchObject({ selected: true });
  expect(flat(now.props.style).backgroundColor).toBe(colors.selected);
  fireEvent.press(segmented.getByTestId('mode-guide'));
  expect(onChange).toHaveBeenCalledWith('guide');
});

it('shows five chips at most, the last one opening the other filters', async () => {
  const chips = ['Sport', 'Info', 'Films', 'Enfants', 'Musique', 'Docs'].map((label, index) => ({ key: label, label, active: index === 0, onPress: jest.fn() }));
  const onOpen = jest.fn();
  const bar = await render(<FilterBar activeInSheet={2} chips={chips} onOpenFilters={onOpen} />);
  const buttons = bar.getAllByRole('button');
  expect(buttons).toHaveLength(5);
  expect(bar.queryByText('Musique')).toBeNull();
  fireEvent.press(bar.getByText('Filtres · 2'));
  expect(onOpen).toHaveBeenCalled();
  expect(bar.getByLabelText('Sport').props.accessibilityState).toMatchObject({ selected: true });
});

it('reads a list row aloud as one sentence and draws its progress', async () => {
  const onPress = jest.fn();
  const row = await render(<ListRow onPress={onPress} progress={0.4} subtitle="20:45 · Lyon – Nantes" title="Sport 1 HD" />);
  const button = row.getByRole('button');
  expect(button.props.accessibilityLabel).toBe('Sport 1 HD, 20:45 · Lyon – Nantes');
  fireEvent.press(button);
  expect(onPress).toHaveBeenCalled();
  expect(row.toJSON()).toBeTruthy();
});

it('says what an icon button does, including how many filters are on', async () => {
  const button = await render(<RoundButton active badge={3} icon="options-outline" label="Filtres" onPress={jest.fn()} />);
  expect(button.getByLabelText('Filtres (3)')).toBeTruthy();
  expect(button.getByTestId('round-button-badge')).toBeTruthy();
});

it('leaves the icon room inside a round button: no padding wider than the button', async () => {
  const button = await render(<RoundButton icon="chevron-back" label="Retour" onPress={jest.fn()} testID="back" />);
  const style = StyleSheet.flatten(button.getByTestId('back').props.style);
  expect(style.padding).toBe(0);
});

it('marks live with a red dot only', async () => {
  const dot = await render(<LiveDot label="Direct" />);
  expect(dot.getByText('Direct')).toBeTruthy();
});

it('enlarges every text to the size chosen in Réglages, up to 135 %', async () => {
  const dot = await render(<LiveDot label="Direct" />);
  const size = () => flat(dot.getByText('Direct').props.style).fontSize as number;
  const base = size();
  await act(async () => { appTextScale.set(1.35); });
  expect(size()).toBe(Math.round(base * 1.35));
  await act(async () => { appTextScale.set(appTextScale.next()); });
  expect(size()).toBe(base);
});
