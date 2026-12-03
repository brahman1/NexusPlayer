import { act, fireEvent, render } from '@testing-library/react-native';
import { HeroCarousel, PlatformTile, WideCard, type HeroSlide } from '../components/Showcase';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));

const slide = (title: string, onPress = jest.fn()): HeroSlide => ({ key: title, eyebrow: 'POUR VOUS', title, description: `${title} plot`, meta: ['2010', null, 'Action'], primary: { label: `Regarder ${title}`, icon: 'play', onPress } });

describe('Showcase', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('rotates titles on its own and plays the one shown', async () => {
    const play = jest.fn();
    const view = await render(<HeroCarousel slides={[slide('Inception', play), slide('Dune')]} />);
    expect(view.getByText('Inception')).toBeTruthy();
    expect(view.getByText('2010  ·  Action')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Regarder Inception'));
    expect(play).toHaveBeenCalledTimes(1);
    await act(async () => { jest.advanceTimersByTime(8000); });
    expect(view.getByText('Dune')).toBeTruthy();
    await view.unmount();
  });

  it('never changes the title under a focused button', async () => {
    const view = await render(<HeroCarousel slides={[slide('Inception'), slide('Dune')]} />);
    await fireEvent(view.getByLabelText('Regarder Inception'), 'focus', {});
    await act(async () => { jest.advanceTimersByTime(20000); });
    expect(view.getByText('Inception')).toBeTruthy();
    await fireEvent(view.getByLabelText('Regarder Inception'), 'blur', {});
    await act(async () => { jest.advanceTimersByTime(8000); });
    expect(view.getByText('Dune')).toBeTruthy();
    await view.unmount();
  });

  it('jumps to a title from its dot', async () => {
    const view = await render(<HeroCarousel slides={[slide('Inception'), slide('Dune'), slide('Heat')]} />);
    await fireEvent.press(view.getByLabelText('Afficher Heat'));
    expect(view.getByText('Heat')).toBeTruthy();
    await view.unmount();
  });

  it('labels progress cards and platform tiles for screen readers', async () => {
    const view = await render(<><WideCard badge="Épisode suivant" imageUrl={null} onPress={jest.fn()} progress={0.4} subtitle="S1 E3" title="Dark" /><PlatformTile count={120} name="Netflix" onPress={jest.fn()} /></>);
    expect(view.getByLabelText('Dark, S1 E3, Épisode suivant')).toBeTruthy();
    expect(view.getByLabelText('Netflix, 120 titres')).toBeTruthy();
    await view.unmount();
  });
});
