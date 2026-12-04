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
import { colors, motion, radii, spacing } from '../theme/tokens';

type FocusableCardProps = PropsWithChildren<
  Omit<PressableProps, 'style'> & {
    autoFocus?: boolean;
    style?: StyleProp<ViewStyle>;
    /** Replaces the focused surface, for cards that keep their own colour (amber buttons). */
    focusedStyle?: StyleProp<ViewStyle>;
  }
>;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const easing = Easing.bezier(...motion.easing);

/**
 * Anything the remote can reach. With focus it grows a little, gets a light outline and an amber glow;
 * with reduced motion it does not grow, the outline stays. The border is always drawn, transparent at
 * rest, so focusing never moves the content.
 */
export function FocusableCard({
  autoFocus = false,
  children,
  focusedStyle,
  onBlur,
  onFocus,
  onPressIn,
  onPressOut,
  style,
  ...props
}: FocusableCardProps) {
  const [focused, setFocused] = useState(false);
  const [pressed, setPressed] = useState(false);
  const reduced = useReducedMotion();
  const grow = useAnimatedStyle(() => ({
    transform: [{ scale: reduced ? 1 : withTiming(focused ? motion.focusScale : 1, { duration: motion.focus, easing }) }],
  }), [focused, reduced]);

  return (
    <AnimatedPressable
      {...props}
      hasTVPreferredFocus={Platform.isTV && autoFocus}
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
    boxShadow: '0 0 16px 2px rgba(255, 178, 62, 0.45)',
    zIndex: 1,
  },
  pressed: {
    opacity: 0.78,
  },
});
