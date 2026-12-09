import { act, fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { FocusableCard } from '../components/FocusableCard';
import { ActionButton } from '../components/NexusUI';
import { NexusText, Text } from '../components/NexusText';
import { preferences } from '../storage/preferences';
import { colors, motion } from '../theme/tokens';
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));

// WCAG relative luminance and contrast ratio.
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
};

describe('the Salle obscure colours', () => {
  it('keep small text readable from the sofa', () => {
    for (const ground of [colors.background, colors.surface, colors.surfaceRaised]) {
      expect(contrast(colors.text, ground)).toBeGreaterThanOrEqual(7);
      expect(contrast(colors.textMuted, ground)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(colors.onAccent, colors.accent)).toBeGreaterThanOrEqual(7);
    expect(contrast(colors.accent, colors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.live, colors.background)).toBeGreaterThanOrEqual(4.5);
    // A chosen chip or segment: dark text on the light selection.
    expect(contrast(colors.onSelected, colors.selected)).toBeGreaterThanOrEqual(7);
    // The import pill and the « ⋯ » sheet sit on the highest surface.
    expect(contrast(colors.text, colors.surfaceHigh)).toBeGreaterThanOrEqual(7);
    expect(contrast(colors.textMuted, colors.surfaceHigh)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.live, colors.surface)).toBeGreaterThanOrEqual(4.5);
    // The focus outline stands out from a focused card.
    expect(contrast(colors.focus, colors.surfaceRaised)).toBeGreaterThanOrEqual(3);
  });
});

describe('focus', () => {
  const style = (view: Awaited<ReturnType<typeof render>>) => StyleSheet.flatten(view.getByLabelText('Carte').props.style);
  afterEach(() => preferences.setReduceMotion(false));

  it('grows the focused card and draws its outline without moving the content', async () => {
    const view = await render(<FocusableCard accessibilityLabel="Carte" />);
    const rest = style(view);
    await fireEvent(view.getByLabelText('Carte'), 'focus', {});
    expect(style(view)).toMatchObject({ borderColor: colors.focus, borderWidth: rest.borderWidth, transform: [{ scale: motion.focusScale }] });
    await view.unmount();
  });

  it('keeps the outline but does not grow when the user reduced motion', async () => {
    preferences.setReduceMotion(true);
    const view = await render(<FocusableCard accessibilityLabel="Carte" />);
    await fireEvent(view.getByLabelText('Carte'), 'focus', {});
    expect(style(view)).toMatchObject({ borderColor: colors.focus, transform: [{ scale: 1 }] });
    await act(async () => preferences.setReduceMotion(false));
    expect(style(view).transform).toEqual([{ scale: motion.focusScale }]);
    await view.unmount();
  });
});

describe('text', () => {
  it('is set in Inter, at the weight asked', async () => {
    const view = await render(<><Text style={{ fontWeight: '900' }}>Titre</Text><NexusText variant="caption">Légende</NexusText><Text style={{ fontFamily: 'monospace' }}>Code</Text></>);
    expect(StyleSheet.flatten(view.getByText('Titre').props.style)).toMatchObject({ fontFamily: expect.stringMatching(/^Inter/), fontWeight: '700' });
    expect(StyleSheet.flatten(view.getByText('Légende').props.style)).toMatchObject({ fontFamily: expect.stringMatching(/^Inter/), fontWeight: '400', color: colors.textMuted });
    expect(StyleSheet.flatten(view.getByText('Code').props.style).fontFamily).toBe('monospace');
  });
});

describe('amber buttons', () => {
  it('stay amber with dark text when focused', async () => {
    const view = await render(<ActionButton label="Regarder" />);
    await fireEvent(view.getByLabelText('Regarder'), 'focus', {});
    expect(StyleSheet.flatten(view.getByLabelText('Regarder').props.style).backgroundColor).toBe(colors.accentStrong);
    expect(StyleSheet.flatten(view.getByText('Regarder').props.style).color).toBe(colors.onAccent);
    expect(contrast(colors.onAccent, colors.accentStrong)).toBeGreaterThanOrEqual(7);
  });
});
