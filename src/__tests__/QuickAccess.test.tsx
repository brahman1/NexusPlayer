import { fireEvent, render } from '@testing-library/react-native';
import { QuickAccess } from '../components/QuickAccess';
import { initializeAppLanguage } from '../i18n';

const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ navigate: mockNavigate }) }));

beforeAll(() => { initializeAppLanguage('fr'); });

it('opens live TV, movies or series in one tap from Home', async () => {
  const doors = await render(<QuickAccess />);
  fireEvent.press(doors.getByLabelText('Direct'));
  fireEvent.press(doors.getByLabelText('Séries'));
  expect(mockNavigate.mock.calls).toEqual([['/(tabs)/live'], [{ pathname: '/(tabs)/explore', params: { kind: 'series' } }]]);
});
