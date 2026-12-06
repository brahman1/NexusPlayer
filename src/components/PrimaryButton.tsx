import { Platform, type PressableProps, type StyleProp, StyleSheet, type ViewStyle } from 'react-native';
import { Text } from './NexusText';

import { colors, radii, spacing, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

type PrimaryButtonProps = Omit<PressableProps, 'style'> & {
  label: string;
  autoFocus?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function PrimaryButton({ label, autoFocus, style, ...props }: PrimaryButtonProps) {
  return (
    <FocusableCard {...props} autoFocus={autoFocus} focusedStyle={styles.focused} style={[styles.button, style]}>
      <Text style={styles.label}>{label}</Text>
    </FocusableCard>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: colors.accent,
    borderRadius: radii.pill,
    flexShrink: 1,
    maxWidth: '100%',
    minHeight: 52,
    minWidth: 120,
    overflow: 'hidden',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
  },
  focused: { backgroundColor: colors.accentStrong },
  label: {
    color: colors.onAccent,
    flexShrink: 1,
    fontSize: textScale.body,
    fontWeight: '700',
    textAlign: 'center',
    flexWrap: 'wrap',
  },
});
