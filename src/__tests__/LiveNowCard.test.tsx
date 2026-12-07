import { render } from '@testing-library/react-native';
import { LiveNowCard } from '../components/LiveNowCard';
import { initializeAppLanguage } from '../i18n';
import type { LiveTile } from '../services/homeFeed';

beforeAll(() => { initializeAppLanguage('fr'); });

const tile = (isFavorite: boolean) => ({ station: { id: 's1', name: 'TF1', logoUrl: null, isFavorite, variants: [] }, now: null, next: null }) as unknown as LiveTile;

it('marks a favorite channel on its card', async () => {
  const favorite = await render(<LiveNowCard tile={tile(true)} width={240} now={0} onPress={jest.fn()} />);
  expect(favorite.getByTestId('live-card-favorite')).toBeTruthy();
  expect(favorite.getByRole('button').props.accessibilityLabel).toMatch(/^TF1, favori,/);
});

it('leaves other cards plain', async () => {
  const plain = await render(<LiveNowCard tile={tile(false)} width={240} now={0} onPress={jest.fn()} />);
  expect(plain.queryByTestId('live-card-favorite')).toBeNull();
});
