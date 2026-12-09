import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet } from 'react-native';

import { useI18n } from '../i18n';
import { describeImportActivity, useImportActivity } from '../services/importActivity';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { Text } from './NexusText';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

/**
 * A small floating pill while an import goes on in the background (films, series, then their
 * classification). It sits over the bottom of the screen instead of pushing every page down: the viewer
 * watches and browses meanwhile and knows the rest is coming. On phones a tap shows the whole sentence.
 * It takes no focus: the remote never stops on it.
 */
export function BackgroundActivityBar() {
  const { language, tx } = useI18n();
  const [open, setOpen] = useState(false);
  const text = describeImportActivity(useImportActivity(), language, tx);
  if (!text) return null;
  return <Pressable accessibilityLabel={text} accessibilityLiveRegion="polite" accessibilityRole="text" focusable={false} onPress={() => setOpen((value) => !value)} pointerEvents="box-only" style={[styles.pill, open && styles.pillOpen]} testID="background-activity">
    <ActivityIndicator color={colors.accent} size="small" />
    <Text numberOfLines={open ? 3 : 1} style={styles.text}>{text}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  pill: { alignItems: 'center', alignSelf: 'center', backgroundColor: colors.surfaceHigh, borderRadius: radii.pill, bottom: spacing.md, flexDirection: 'row', gap: spacing.sm, maxWidth: '86%', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, position: 'absolute', zIndex: 10 },
  pillOpen: { borderRadius: radii.lg },
  text: { color: colors.text, flexShrink: 1, fontSize: textScale.meta },
});
