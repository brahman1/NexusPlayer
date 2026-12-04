import Ionicons from '@expo/vector-icons/Ionicons';
import { type Href, useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/NexusText';
import { FocusableCard } from '../components/FocusableCard';
import { PageHeader } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { colors, spacing } from '../theme/tokens';
import { useI18n } from '../i18n';

const destinations = [
  ['Mon univers', 'My world', 'sparkles-outline', '/(tabs)/content-preferences'],
  ['Rechercher', 'Search', 'search-outline', '/(tabs)/search'],
  ['Guide TV', 'TV guide', 'calendar-outline', '/(tabs)/guide'],
  ['Favoris', 'Favorites', 'heart-outline', '/(tabs)/my-list'],
  ['Sources', 'Sources', 'library-outline', '/(tabs)/library'],
  ['Réglages', 'Settings', 'settings-outline', '/(tabs)/settings'],
  ['Confidentialité et mentions légales', 'Privacy and legal', 'shield-checkmark-outline', '/legal'],
] as const;

export function MoreScreen() {
  const router = useRouter();
  const { tx } = useI18n();
  return <Screen navigation><ScrollView contentContainerStyle={styles.container}>
    <PageHeader eyebrow="NEXUSPLAYER" subtitle={tx('Sources, préférences et réglages de votre expérience.', 'Sources, preferences and experience settings.')} title={tx('Mon espace', 'My space')} />
    <View style={styles.list}>{destinations.map(([french, english, icon, href]) => { const label = tx(french, english); return <FocusableCard accessibilityLabel={label} accessibilityRole="button" key={href} onPress={() => router.push(href as Href)} style={styles.row}><Ionicons color={colors.accentStrong} name={icon} size={24} /><Text style={styles.label}>{label}</Text><Ionicons color={colors.textMuted} name="chevron-forward" size={22} /></FocusableCard>; })}</View>
  </ScrollView></Screen>;
}

const styles = StyleSheet.create({
  container: { gap: spacing.lg, padding: spacing.lg, paddingBottom: 96 },
  list: { gap: spacing.sm },
  row: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, minHeight: 64, padding: spacing.md },
  label: { color: colors.text, flex: 1, fontSize: 17, fontWeight: '800' },
});
