import { render } from '@testing-library/react-native';
import { LiveNowCard, LiveNowRow } from '../components/LiveNowCard';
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

it('lists a channel on a phone as a row: name, what is on, and a heart for a favorite', async () => {
  const slot = { title: 'Journal', startsAt: '2026-12-09T12:00:00Z', endsAt: '2026-12-09T13:00:00Z' };
  const row = await render(<LiveNowRow tile={{ ...tile(true), now: slot } as unknown as LiveTile} now={Date.parse('2026-12-09T12:30:00Z')} onPress={jest.fn()} />);
  expect(row.getAllByText('TF1')).toHaveLength(2); // No logo: its first letters stand in.
  expect(row.getByText(/Journal$/)).toBeTruthy();
  expect(row.getByTestId('live-row-favorite')).toBeTruthy();
  const plain = await render(<LiveNowRow tile={tile(false)} now={0} onPress={jest.fn()} />);
  expect(plain.getByText('Programme non communiqué')).toBeTruthy();
  expect(plain.queryByTestId('live-row-favorite')).toBeNull();
});
