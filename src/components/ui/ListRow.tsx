import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { directionalIconStyle } from '../../i18n';
import { touchTarget } from '../../theme/screen';
import { colors, radii, spacing } from '../../theme/tokens';
import { FocusableCard } from '../FocusableCard';
import { Text } from '../NexusText';
import { iconSize, textScale } from './kitStyles';
import type { IconName } from './RoundButton';

/**
 * One line of any list: a visual (logo, poster, icon), a title, a subtitle and an accessory on the right.
 * Used for channels, search results, settings, profile entries and sources, so every list reads alike.
 * `progress` (0..1) draws the thin amber bar under the subtitle (programme aired, episode watched).
 */
export function ListRow({ title, subtitle, leading, icon, trailing, chevron = false, progress, onPress, onLongPress, accessibilityLabel, focusKey, autoFocus, testID }: {
  title: string;
  subtitle?: string | null;
  leading?: ReactNode;
  icon?: IconName;
  trailing?: ReactNode;
  chevron?: boolean;
  progress?: number;
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityLabel?: string;
  focusKey?: string;
  autoFocus?: boolean;
  testID?: string;
}) {
  const label = accessibilityLabel ?? [title, subtitle].filter(Boolean).join(', ');
  return <FocusableCard accessibilityLabel={label} accessibilityRole={onPress ? 'button' : undefined} autoFocus={autoFocus} disabled={!onPress && !onLongPress} focusKey={focusKey} onLongPress={onLongPress} onPress={onPress} still style={styles.row} testID={testID}>
    {leading ?? (icon ? <View style={styles.iconBox}><Ionicons color={colors.textMuted} name={icon} size={iconSize} style={directionalIconStyle(icon)} /></View> : null)}
    <View style={styles.body}>
      <Text numberOfLines={1} style={styles.title}>{title}</Text>
      {subtitle ? <Text numberOfLines={1} style={styles.subtitle}>{subtitle}</Text> : null}
      {progress !== undefined ? <View style={styles.track}><View style={[styles.fill, { width: `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%` }]} /></View> : null}
    </View>
    {trailing}
    {chevron ? <Ionicons color={colors.textSubtle} name="chevron-forward" size={18} style={directionalIconStyle('chevron-forward')} /> : null}
  </FocusableCard>;
}

/** The 16:10 box rows put a channel logo or a poster crop in. */
export function RowArtwork({ children }: { children?: ReactNode }) {
  return <View style={styles.artwork}>{children}</View>;
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', borderRadius: radii.md, flexDirection: 'row', gap: spacing.md, minHeight: touchTarget(64), paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  iconBox: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.md, height: 40, justifyContent: 'center', width: 40 },
  artwork: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.sm, height: 44, justifyContent: 'center', overflow: 'hidden', width: 70 },
  body: { flex: 1, gap: 2, minWidth: 0 },
  title: { color: colors.text, fontSize: textScale.cardTitle, fontWeight: '600' },
  subtitle: { color: colors.textMuted, fontSize: textScale.meta },
  track: { backgroundColor: colors.surfaceHigh, borderRadius: radii.pill, height: 3, marginTop: spacing.xs, overflow: 'hidden' },
  fill: { backgroundColor: colors.accent, height: 3 },
});
