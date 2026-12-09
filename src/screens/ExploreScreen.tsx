import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { FocusableCard } from '../components/FocusableCard';
import { Text } from '../components/NexusText';
import { useI18n } from '../i18n';
import type { CatalogKind } from '../repositories/CatalogRepository';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { CatalogScreen } from './CatalogScreen';

const textScale = Platform.isTV ? typography.tv : typography.mobile;
/** The last choice, kept while the app runs: coming back to the tab shows the same list. */
let lastKind: CatalogKind = 'movie';
const rememberKind = (next: CatalogKind) => { lastKind = next; };

/**
 * The phone's Films & Séries tab: the catalog itself at once, with a Films / Séries switch at the top,
 * instead of a menu to go through first. Personalizing and sources live in Profile.
 */
export function ExploreScreen() {
  const { tx } = useI18n();
  const [kind, setKind] = useState<CatalogKind>(lastKind);
  const choose = (next: CatalogKind) => { rememberKind(next); setKind(next); };
  const options: [CatalogKind, string][] = [['movie', tx('Films', 'Movies')], ['series', tx('Séries', 'Series')]];
  const kindSwitch = <View accessibilityRole="tablist" style={styles.switch}>
    {options.map(([value, label]) => <FocusableCard accessibilityRole="tab" accessibilityState={{ selected: kind === value }} key={value} onPress={() => choose(value)}
      still style={[styles.segment, kind === value && styles.segmentActive]}>
      <Text style={[styles.segmentText, kind === value && styles.segmentTextActive]}>{label}</Text>
    </FocusableCard>)}
  </View>;
  return <CatalogScreen key={kind} kind={kind} kindSwitch={kindSwitch} />;
}

const styles = StyleSheet.create({
  switch: { backgroundColor: colors.surface, borderRadius: radii.md, flexDirection: 'row', gap: 4, padding: 4 },
  segment: { backgroundColor: 'transparent', borderRadius: radii.sm + 2, justifyContent: 'center', minHeight: 40, paddingHorizontal: spacing.lg, paddingVertical: 0 },
  segmentActive: { backgroundColor: colors.accent },
  segmentText: { color: colors.textMuted, fontSize: textScale.label + 1, fontWeight: '700' },
  segmentTextActive: { color: colors.onAccent },
});
