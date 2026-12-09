import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useI18n } from '../../i18n';
import { useScreenSize } from '../../theme/screen';
import { colors, spacing } from '../../theme/tokens';
import { Text } from '../NexusText';
import { textScale } from './kitStyles';
import { RoundButton, type IconName } from './RoundButton';

export type AppBarAction = { icon: IconName; label: string; onPress: () => void; active?: boolean; badge?: number; testID?: string };

/**
 * The top of every screen: an optional back button, the title, and at most two icon actions.
 * Rule « 3 commandes au plus » : the bar itself uses two of them, the screen gets one more (a Segmented).
 */
export function AppBar({ title, onBack, actions = [], leading }: { title: string; onBack?: () => void; actions?: AppBarAction[]; leading?: ReactNode }) {
  const { tx } = useI18n();
  const { gutter } = useScreenSize();
  if (__DEV__ && actions.length > 2) console.warn(`AppBar « ${title} » : ${actions.length} actions, 2 au plus.`);
  return <View style={[styles.bar, { paddingHorizontal: gutter }]}>
    {onBack ? <RoundButton icon="chevron-back" label={tx('Retour', 'Back')} onPress={onBack} testID="appbar-back" /> : null}
    {leading}
    <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{title}</Text>
    {actions.slice(0, 2).map((action) => <RoundButton key={action.label} {...action} />)}
  </View>;
}

const styles = StyleSheet.create({
  bar: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, minHeight: 56, paddingVertical: spacing.sm },
  title: { color: colors.text, flex: 1, fontSize: textScale.pageTitle, fontWeight: '700', letterSpacing: -0.5 },
});
