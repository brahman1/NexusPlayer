import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import { useRailLayout } from '../hooks/useRailLayout';
import { useI18n } from '../i18n';
import { colors, layout } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';

/** Search at the top of phone screens; TVs and tablets reach it from the rail. */
export function SearchShortcut() {
  const router = useRouter();
  const rail = useRailLayout();
  const { tx } = useI18n();
  if (rail) return null;
  return (
    <FocusableCard accessibilityLabel={tx('Rechercher', 'Search')} accessibilityRole="button" onPress={() => router.navigate('/(tabs)/search')} style={styles.button}>
      <Ionicons color={colors.text} name="search-outline" size={22} />
    </FocusableCard>
  );
}

const styles = StyleSheet.create({
  button: { alignItems: 'center', borderRadius: layout.touchTarget / 2, height: layout.touchTarget, justifyContent: 'center', padding: 0, width: layout.touchTarget },
});
