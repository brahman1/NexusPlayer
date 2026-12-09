import Ionicons from '@expo/vector-icons/Ionicons';
import type { PropsWithChildren } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useI18n } from '../../i18n';
import { touchTarget, useScreenSize } from '../../theme/screen';
import { colors, overlays, radii, spacing } from '../../theme/tokens';
import { FocusableCard } from '../FocusableCard';
import { Text } from '../NexusText';
import { textScale } from './kitStyles';

export type FilterChipItem = { key: string; label: string; active: boolean; onPress: () => void };

export const MAX_VISIBLE_CHIPS = 5;

/**
 * The single chip row a screen may have: at most five chips, then « Filtres » which opens the sheet
 * holding everything else. Active chips are light on grey (amber stays for the primary action).
 */
export function FilterBar({ chips, onOpenFilters, activeInSheet = 0, testID }: { chips: FilterChipItem[]; onOpenFilters?: () => void; activeInSheet?: number; testID?: string }) {
  const { tx } = useI18n();
  const visible = chips.slice(0, onOpenFilters ? MAX_VISIBLE_CHIPS - 1 : MAX_VISIBLE_CHIPS);
  return <ScrollView contentContainerStyle={styles.row} horizontal showsHorizontalScrollIndicator={false} testID={testID}>
    {visible.map((chip) => <Chip active={chip.active} key={chip.key} label={chip.label} onPress={chip.onPress} />)}
    {onOpenFilters ? <Chip active={activeInSheet > 0} icon label={activeInSheet > 0 ? `${tx('Filtres', 'Filters')} · ${activeInSheet}` : tx('Filtres', 'Filters')} onPress={onOpenFilters} /> : null}
  </ScrollView>;
}

function Chip({ label, active, onPress, icon = false }: { label: string; active: boolean; onPress: () => void; icon?: boolean }) {
  return <FocusableCard accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} still style={[styles.chip, active && styles.chipActive]}>
    {icon ? <Ionicons color={active ? colors.onSelected : colors.textMuted} name="options-outline" size={16} /> : null}
    <Text numberOfLines={1} style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
  </FocusableCard>;
}

/**
 * A bottom sheet on phones, a centred panel on TV and tablets, for every filter that does not fit the bar.
 * Children are the sections (countries, themes, sort…); the footer button closes it.
 */
export function FilterSheet({ visible, title, onClose, onReset, children }: PropsWithChildren<{ visible: boolean; title: string; onClose: () => void; onReset?: () => void }>) {
  const { tx } = useI18n();
  const { compact } = useScreenSize();
  return <Modal animationType={compact ? 'slide' : 'fade'} onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']} transparent visible={visible}>
    <View style={[styles.backdrop, compact ? styles.backdropSheet : styles.backdropCentre]}>
      <Pressable accessibilityLabel={tx('Fermer', 'Close')} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View style={[styles.sheet, compact ? styles.sheetPhone : styles.sheetWide]}>
        <View style={styles.sheetHeader}>
          <Text accessibilityRole="header" style={styles.sheetTitle}>{title}</Text>
          {onReset ? <FocusableCard accessibilityRole="button" onPress={onReset} still style={styles.reset}><Text style={styles.resetText}>{tx('Tout effacer', 'Clear all')}</Text></FocusableCard> : null}
        </View>
        <ScrollView contentContainerStyle={styles.sheetBody}>{children}</ScrollView>
        <FocusableCard accessibilityRole="button" autoFocus focusedStyle={styles.doneFocused} onPress={onClose} style={styles.done}><Text style={styles.doneText}>{tx('Voir les résultats', 'Show results')}</Text></FocusableCard>
      </View>
    </View>
  </Modal>;
}

/** A titled group of chips inside the sheet; wraps instead of scrolling. */
export function FilterSection({ title, chips }: { title: string; chips: FilterChipItem[] }) {
  return <View style={styles.section}>
    <Text style={styles.sectionTitle}>{title}</Text>
    <View style={styles.wrap}>{chips.map((chip) => <Chip active={chip.active} key={chip.key} label={chip.label} onPress={chip.onPress} />)}</View>
  </View>;
}

const styles = StyleSheet.create({
  row: { gap: spacing.sm, paddingVertical: spacing.xs },
  chip: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.pill, flexDirection: 'row', gap: spacing.xs + 2, minHeight: touchTarget(40), paddingHorizontal: spacing.md },
  chipActive: { backgroundColor: colors.selected },
  chipText: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  chipTextActive: { color: colors.onSelected, fontWeight: '700' },
  backdrop: { backgroundColor: overlays.video, flex: 1 },
  backdropSheet: { justifyContent: 'flex-end' },
  backdropCentre: { alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  sheet: { backgroundColor: colors.surface, gap: spacing.md, padding: spacing.lg },
  sheetPhone: { borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, maxHeight: '85%' },
  sheetWide: { borderRadius: radii.lg, maxHeight: '90%', maxWidth: 720, width: '100%' },
  sheetHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  sheetTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  reset: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  resetText: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  sheetBody: { gap: spacing.lg },
  section: { gap: spacing.sm },
  sectionTitle: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  done: { alignItems: 'center', backgroundColor: colors.accent, borderRadius: radii.md, justifyContent: 'center', minHeight: touchTarget(52) },
  doneFocused: { backgroundColor: colors.accentStrong },
  doneText: { color: colors.onAccent, fontSize: textScale.body, fontWeight: '700' },
});
