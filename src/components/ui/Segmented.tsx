import { ScrollView, StyleSheet, View } from 'react-native';
import { touchTarget } from '../../theme/screen';
import { colors, radii, spacing } from '../../theme/tokens';
import { FocusableCard } from '../FocusableCard';
import { Text } from '../NexusText';
import { textScale } from './kitStyles';

export type SegmentOption<K extends string> = { key: K; label: string };

/**
 * The one way to switch between views of the same screen (Maintenant / Ce soir / Guide, Films / Séries,
 * Chaînes / Films / Séries). The selected segment is light on grey; amber stays for primary actions.
 * With more than four options (seasons) it scrolls instead of shrinking the labels.
 */
export function Segmented<K extends string>({ options, value, onChange, testID }: { options: SegmentOption<K>[]; value: K; onChange: (key: K) => void; testID?: string }) {
  const scroll = options.length > 4;
  const items = options.map((option) => {
    const selected = option.key === value;
    return <FocusableCard accessibilityLabel={option.label} accessibilityRole="tab" accessibilityState={{ selected }} key={option.key} onPress={() => onChange(option.key)} still style={[styles.segment, scroll ? styles.scrollSegment : styles.fill, selected && styles.selected]} testID={testID ? `${testID}-${option.key}` : undefined}>
      <Text numberOfLines={1} style={[styles.label, selected && styles.labelSelected]}>{option.label}</Text>
    </FocusableCard>;
  });
  if (scroll) return <ScrollView accessibilityRole="tablist" contentContainerStyle={styles.track} horizontal showsHorizontalScrollIndicator={false} testID={testID}>{items}</ScrollView>;
  return <View accessibilityRole="tablist" style={styles.track} testID={testID}>{items}</View>;
}

const styles = StyleSheet.create({
  track: { backgroundColor: colors.surface, borderRadius: radii.md, flexDirection: 'row', gap: 2, padding: 3 },
  segment: { alignItems: 'center', borderRadius: radii.md - 3, justifyContent: 'center', minHeight: touchTarget(44) - 6, paddingHorizontal: spacing.md },
  fill: { flex: 1 },
  scrollSegment: { minWidth: 72 },
  selected: { backgroundColor: colors.selected },
  label: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  labelSelected: { color: colors.onSelected, fontWeight: '700' },
});
