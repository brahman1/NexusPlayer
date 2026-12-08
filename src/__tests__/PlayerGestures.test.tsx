import { act, fireEvent, render } from '@testing-library/react-native';
import { DoubleTapSeekLayer, DOUBLE_TAP_MS, swipeStep, tapSide } from '../components/PlayerGestures';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

type Element = Parameters<typeof fireEvent.press>[0];
const tap = (target: Element, x: number) => fireEvent.press(target, { nativeEvent: { locationX: x } });

describe('player gestures', () => {
  it('splits the picture in thirds', () => {
    expect(tapSide(50, 300)).toBe('back');
    expect(tapSide(150, 300)).toBeNull();
    expect(tapSide(280, 300)).toBe('forward');
    expect(tapSide(10, 0)).toBeNull();
  });

  it('reads a quick horizontal stroke as a channel change, mirrored right to left', () => {
    expect(swipeStep(-120, 10, 250, false)).toBe(1);
    expect(swipeStep(120, 10, 250, false)).toBe(-1);
    expect(swipeStep(120, 10, 250, true)).toBe(1);
    expect(swipeStep(-40, 0, 200, false)).toBe(0);
    expect(swipeStep(-120, 90, 200, false)).toBe(0);
    expect(swipeStep(-120, 0, 1200, false)).toBe(0);
  });

  it('jumps 10 s on a double tap, 10 more on each further tap, and waits before a single tap', async () => {
    jest.useFakeTimers();
    try {
      const onTap = jest.fn();
      const onSeek = jest.fn();
      const view = await render(<DoubleTapSeekLayer accessibilityLabel="Afficher les commandes" onSeek={onSeek} onTap={onTap} seekable />);
      const layer = view.getByTestId('double-tap-seek');
      await act(async () => { fireEvent(layer.parent!, 'layout', { nativeEvent: { layout: { width: 300, height: 200 } } }); });

      await tap(layer, 260);
      await tap(layer, 270);
      expect(onSeek).toHaveBeenCalledWith(10);
      expect(view.getByText('+10 s')).toBeTruthy();
      await tap(layer, 265);
      expect(onSeek).toHaveBeenCalledTimes(2);
      expect(view.getByText('+20 s')).toBeTruthy();
      await act(async () => { jest.advanceTimersByTime(1000); });
      expect(onTap).not.toHaveBeenCalled();

      await tap(layer, 20);
      expect(onTap).not.toHaveBeenCalled();
      await act(async () => { jest.advanceTimersByTime(DOUBLE_TAP_MS + 10); });
      expect(onTap).toHaveBeenCalledTimes(1);

      await tap(layer, 150);
      expect(onTap).toHaveBeenCalledTimes(2);
    } finally { jest.useRealTimers(); }
  });

  it('keeps every tap a single tap when the stream cannot seek', async () => {
    const onTap = jest.fn();
    const onSeek = jest.fn();
    const view = await render(<DoubleTapSeekLayer accessibilityLabel="Afficher les commandes" onSeek={onSeek} onTap={onTap} seekable={false} />);
    const layer = view.getByTestId('double-tap-seek');
    await tap(layer, 10);
    await tap(layer, 12);
    expect(onSeek).not.toHaveBeenCalled();
    expect(onTap).toHaveBeenCalledTimes(2);
  });
});
