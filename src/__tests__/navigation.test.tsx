import { act, fireEvent, render } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { FocusableCard } from '../components/FocusableCard';
import { isActiveDestination, RAIL_DESTINATIONS } from '../components/NexusNavigation';
import { setCurrentScreen } from '../navigation/focusMemory';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));

describe('the side rail', () => {
  const lit = (pathname: string) => RAIL_DESTINATIONS.filter((item) => isActiveDestination(item, pathname)).map((item) => item.english);

  it('lights exactly one destination for each screen', () => {
    expect(lit('/')).toEqual(['Home']);
    expect(lit('/live')).toEqual(['Live TV']);
    expect(lit('/guide')).toEqual(['Live TV']);
    expect(lit('/player/abc')).toEqual(['Live TV']);
    expect(lit('/media/movie/42')).toEqual(['Movies']);
    expect(lit('/watch/episode/7')).toEqual(['Series']);
    expect(lit('/settings')).toEqual(['My space']);
    expect(lit('/add-playlist')).toEqual(['Sources']);
    expect(lit('/search')).toEqual(['Search']);
  });
});

describe('focus memory', () => {
  beforeEach(() => jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true));
  afterEach(() => jest.restoreAllMocks());

  it('gives the focus back to the card left on a screen when the user returns to it', async () => {
    setCurrentScreen('/');
    const view = await render(<>
      <FocusableCard accessibilityLabel="Premier" autoFocus focusKey="first" />
      <FocusableCard accessibilityLabel="Dune" focusKey="dune" />
    </>);
    const preferred = (label: string) => view.getByLabelText(label).props.hasTVPreferredFocus;
    await fireEvent(view.getByLabelText('Dune'), 'focus', {});
    expect(preferred('Dune')).toBe(false);

    await act(async () => setCurrentScreen('/media/movie/dune'));
    await act(async () => setCurrentScreen('/'));
    expect(preferred('Dune')).toBe(true);
    expect(preferred('Premier')).toBe(true);
    await view.unmount();
  });
});
