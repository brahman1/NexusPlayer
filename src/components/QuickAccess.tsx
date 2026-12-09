import Ionicons from '@expo/vector-icons/Ionicons';
import { type Href, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { useI18n } from '../i18n';
import { touchTarget } from '../theme/screen';
import { colors, radii, spacing } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import { Text } from './NexusText';
import { iconSize, textScale, type IconName } from './ui';

/** Three doors under the Home poster on phones: live TV, movies, series, one tap each. */
export function QuickAccess() {
  const router = useRouter();
  const { tx } = useI18n();
  const doors: { key: string; icon: IconName; label: string; href: Href }[] = [
    { key: 'live', icon: 'tv-outline', label: tx('Direct', 'Live'), href: '/(tabs)/live' },
    { key: 'movies', icon: 'film-outline', label: tx('Films', 'Movies'), href: { pathname: '/(tabs)/explore', params: { kind: 'movie' } } },
    { key: 'series', icon: 'albums-outline', label: tx('Séries', 'Series'), href: { pathname: '/(tabs)/explore', params: { kind: 'series' } } },
  ];
  return <View style={styles.row} testID="quick-access">
    {doors.map((door) => <FocusableCard accessibilityLabel={door.label} accessibilityRole="button" key={door.key} onPress={() => router.navigate(door.href)} still style={styles.door} testID={`quick-${door.key}`}>
      <Ionicons color={colors.text} name={door.icon} size={iconSize} />
      <Text numberOfLines={1} style={styles.label}>{door.label}</Text>
    </FocusableCard>)}
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  door: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.md, flex: 1, gap: spacing.xs, justifyContent: 'center', minHeight: touchTarget(64), paddingVertical: spacing.sm },
  label: { color: colors.text, fontSize: textScale.label, fontWeight: '600' },
});
