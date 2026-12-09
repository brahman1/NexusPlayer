import Ionicons from '@expo/vector-icons/Ionicons';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useI18n } from '../../i18n';
import { touchTarget, useScreenSize } from '../../theme/screen';
import { colors, overlays, radii, spacing } from '../../theme/tokens';
import { FocusableCard } from '../FocusableCard';
import { Text } from '../NexusText';
import { iconSize, textScale } from './kitStyles';
import type { IconName } from './RoundButton';

export type SheetAction = { key: string; icon: IconName; label: string; onPress: () => void; selected?: boolean; testID?: string };

/**
 * The « ⋯ » menu: the actions a screen keeps out of sight (a bottom sheet on phones, a centred panel
 * elsewhere). Each row closes the sheet, then acts.
 */
export function ActionSheet({ visible, title, actions, onClose }: { visible: boolean; title?: string; actions: SheetAction[]; onClose: () => void }) {
  const { tx } = useI18n();
  const { compact } = useScreenSize();
  return <Modal animationType={compact ? 'slide' : 'fade'} onRequestClose={onClose} supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']} transparent visible={visible}>
    <View style={[styles.backdrop, compact ? styles.backdropSheet : styles.backdropCentre]}>
      <Pressable accessibilityLabel={tx('Fermer', 'Close')} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View style={[styles.sheet, compact ? styles.sheetPhone : styles.sheetWide]}>
        {title ? <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{title}</Text> : null}
        {actions.map((action, index) => <FocusableCard accessibilityLabel={action.label} accessibilityRole="button" accessibilityState={action.selected === undefined ? undefined : { selected: action.selected }} autoFocus={index === 0} key={action.key}
          onPress={() => { onClose(); action.onPress(); }} still style={styles.row} testID={action.testID ?? `sheet-${action.key}`}>
          <Ionicons color={action.selected ? colors.accent : colors.text} name={action.icon} size={iconSize} />
          <Text numberOfLines={1} style={styles.label}>{action.label}</Text>
        </FocusableCard>)}
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: overlays.video, flex: 1 },
  backdropSheet: { justifyContent: 'flex-end' },
  backdropCentre: { alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  sheet: { backgroundColor: colors.surface, gap: spacing.xs, padding: spacing.md },
  sheetPhone: { borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, paddingBottom: spacing.xl },
  sheetWide: { borderRadius: radii.lg, maxWidth: 480, width: '100%' },
  title: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600', paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  row: { alignItems: 'center', backgroundColor: 'transparent', borderRadius: radii.md, flexDirection: 'row', gap: spacing.md, minHeight: touchTarget(52), paddingHorizontal: spacing.sm },
  label: { color: colors.text, flex: 1, fontSize: textScale.body, fontWeight: '600' },
});
