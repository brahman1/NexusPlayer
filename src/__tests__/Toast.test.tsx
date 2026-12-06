import { act, render } from '@testing-library/react-native';

import { showToast, TOAST_MS, ToastHost } from '../components/Toast';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('says briefly that an action worked, then goes away', async () => {
  const view = await render(<ToastHost />);
  expect(view.queryByText('Ajouté à Mes favoris')).toBeNull();
  await act(async () => showToast('Ajouté à Mes favoris'));
  expect(view.getByText('Ajouté à Mes favoris')).toBeTruthy();
  // A second action replaces the first message and gets its full time.
  await act(async () => { jest.advanceTimersByTime(TOAST_MS - 500); showToast('Retiré de Mes favoris'); });
  expect(view.queryByText('Ajouté à Mes favoris')).toBeNull();
  await act(async () => { jest.advanceTimersByTime(TOAST_MS - 500); });
  expect(view.getByText('Retiré de Mes favoris')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(2000); });
  expect(view.queryByText('Retiré de Mes favoris')).toBeNull();
  await view.unmount();
});

it('shows it above an open sheet, then in the app again once the sheet closes', async () => {
  const app = await render(<ToastHost />);
  const sheet = await render(<ToastHost />);
  await act(async () => showToast('Catégories fusionnées'));
  expect(sheet.getByText('Catégories fusionnées')).toBeTruthy();
  expect(app.queryByText('Catégories fusionnées')).toBeNull();
  await sheet.unmount();
  await act(async () => showToast('Chaîne personnalisée'));
  expect(app.getByText('Chaîne personnalisée')).toBeTruthy();
  await app.unmount();
});
