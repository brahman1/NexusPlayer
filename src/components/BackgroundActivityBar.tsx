import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';

import { useI18n } from '../i18n';
import { describeImportActivity, useImportActivity } from '../services/importActivity';
import { colors, spacing, typography } from '../theme/tokens';
import { Text } from './NexusText';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

/**
 * One quiet line above every screen while an import goes on in the background (films, series, then
 * their classification): the viewer watches and browses meanwhile, and knows the rest is coming. It takes
 * no focus: the remote never stops on it.
 */
export function BackgroundActivityBar() {
  const { language, tx } = useI18n();
  const text = describeImportActivity(useImportActivity(), language, tx);
  if (!text) return null;
  return <View accessible accessibilityLiveRegion="polite" accessibilityLabel={text} focusable={false} testID="background-activity" style={styles.bar}>
    <ActivityIndicator color={colors.accent} size="small" />
    <Text numberOfLines={1} style={styles.text}>{text}</Text>
  </View>;
}

const styles = StyleSheet.create({
  bar: { alignItems: 'center', backgroundColor: colors.surface, borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: 6 },
  text: { color: colors.textMuted, flexShrink: 1, fontSize: textScale.meta },
});
