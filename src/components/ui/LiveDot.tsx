import { StyleSheet, View } from 'react-native';
import { colors, radii, spacing } from '../../theme/tokens';
import { Text } from '../NexusText';
import { textScale } from './kitStyles';

/** The only place red appears: a small dot, with an optional word next to it. Never a red block. */
export function LiveDot({ label, size = 8 }: { label?: string; size?: number }) {
  return <View accessibilityLabel={label} style={styles.row}>
    <View style={[styles.dot, { width: size, height: size }]} />
    {label ? <Text style={styles.label}>{label}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs + 2 },
  dot: { backgroundColor: colors.live, borderRadius: radii.pill },
  label: { color: colors.text, fontSize: textScale.badge, fontWeight: '700' },
});
