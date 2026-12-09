import type { PropsWithChildren } from 'react';
import { useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, { Easing, useAnimatedStyle, withTiming } from 'react-native-reanimated';

import { useReducedMotion } from '../hooks/useReducedMotion';
import { focusMemory, useCurrentScreen } from '../navigation/focusMemory';
import { readsSelectHold, selectWasHeld } from '../navigation/selectHold';
import { colors, overlays, motion, radii, spacing } from '../theme/tokens';

type FocusableCardProps = PropsWithChildren<
  Omit<PressableProps, 'style'> & {
    autoFocus?: boolean;
    style?: StyleProp<ViewStyle>;
    /** Replaces the focused surface, for cards that keep their own colour (amber buttons). */
    focusedStyle?: StyleProp<ViewStyle>;
    /** Remembered as this screen's focus when the user leaves it, and focused again on return. */
    focusKey?: string;
    /** No growing on focus, for items packed against an edge (the rail). */
    still?: boolean;
    /** Asks for the focus while true (the guide cell covering the time the viewer moves down at). */
    preferred?: boolean;
  }
>;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const easing = Easing.bezier(...motion.easing);

/**
 * Anything the remote can reach. With focus it grows a little, gets a light outline and an amber glow;
 * with reduced motion it does not grow, the outline stays. The border is always drawn, transparent at
 * rest, so focusing never moves the content.
 */
export function FocusableCard({ focusKey, ...props }: FocusableCardProps) {
  return focusKey ? <RememberedCard focusKey={focusKey} {...props} /> : <Card {...props} />;
}

// Only remembered cards follow the current path: the others do not re-render at each navigation.
function RememberedCard({ focusKey, onFocus, ...props }: FocusableCardProps & { focusKey: string }) {
  const pathname = useCurrentScreen();
  // The screen this card belongs to: the path when it appeared.
  const [screen] = useState(pathname);
  const [restore, setRestore] = useState(() => focusMemory.recall(pathname) === focusKey);
  // Back on this screen: the card it had in focus asks for the focus again.
  const [seen, setSeen] = useState(pathname);
  if (seen !== pathname) {
    setSeen(pathname);
    if (pathname === screen && focusMemory.recall(screen) === focusKey) setRestore(true);
  }
  return <Card {...props} preferred={restore} onFocus={(event) => {
    focusMemory.remember(screen, focusKey);
    setRestore(false);
    onFocus?.(event);
  }} />;
}

function Card({
  autoFocus = false,
  preferred = false,
  still = false,
  children,
  focusedStyle,
  onBlur,
  onFocus,
  onLongPress,
  onPress,
  onPressIn,
  onPressOut,
  style,
  ...props
}: Omit<FocusableCardProps, 'focusKey'> & { preferred?: boolean }) {
  const [focused, setFocused] = useState(false);
  const [pressed, setPressed] = useState(false);
  const reduced = useReducedMotion();
  const grow = useAnimatedStyle(() => ({
    transform: [{ scale: reduced || still ? 1 : withTiming(focused ? motion.focusScale : 1, { duration: motion.focus, easing }) }],
  }), [focused, reduced, still]);

  return (
    <AnimatedPressable
      {...props}
      hasTVPreferredFocus={Platform.isTV && (autoFocus || preferred)}
      // Android TV reports OK held only as a press: the hold, read from the keys, chooses the long press.
      onLongPress={readsSelectHold ? undefined : onLongPress}
      onPress={readsSelectHold && onLongPress ? (event) => (selectWasHeld() ? onLongPress : onPress)?.(event) : onPress}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onPressIn={(event) => {
        setPressed(true);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        onPressOut?.(event);
      }}
      style={[styles.base, style, focused && styles.focused, focused && focusedStyle, pressed && styles.pressed, grow]}
    >
      {children}
    </AnimatedPressable>
  );
}

/** The same card under the redesign's name. */
export const Focusable = FocusableCard;

const styles = StyleSheet.create({
  base: {
    backgroundColor: colors.surface,
    borderColor: 'transparent',
    borderRadius: radii.md,
    borderWidth: 3,
    padding: spacing.lg,
  },
  focused: {
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.focus,
    boxShadow: `0 0 16px 2px ${overlays.accentHalo}`,
    zIndex: 1,
  },
  pressed: {
    opacity: 0.78,
  },
});
