import Ionicons from '@expo/vector-icons/Ionicons';
import { type Href, useRouter } from 'expo-router';
import { Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '../components/NexusText';
import { FocusableCard } from '../components/FocusableCard';
import { PageHeader } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { layout, colors, spacing, typography } from '../theme/tokens';
import { useI18n, directionalIconStyle } from '../i18n';
const textScale = Platform.isTV ? typography.tv : typography.mobile;

// Each place: French and English names, then what is found there.
const destinations = [
  ['Mon univers', 'My world', 'Pays, langues et thèmes mis en avant', 'Countries, languages and themes put first', 'sparkles-outline', '/(tabs)/content-preferences'],
  ['Sources', 'Sources', 'Vos listes M3U et comptes Xtream', 'Your M3U lists and Xtream accounts', 'server-outline', '/(tabs)/library'],
  ['Réglages', 'Settings', 'Langue, affichage et accessibilité', 'Language, display and accessibility', 'settings-outline', '/(tabs)/settings'],
  ['Ma liste', 'My list', 'Vos chaînes, films et séries favoris', 'Your favorite channels, movies and series', 'bookmark-outline', '/(tabs)/my-list'],
  ['Guide TV', 'TV guide', 'Les programmes des chaînes, heure par heure', 'Channel programmes, hour by hour', 'calendar-outline', '/(tabs)/guide'],
  ['Recherche', 'Search', 'Chaînes, programmes, films et séries', 'Channels, programmes, movies and series', 'search-outline', '/(tabs)/search'],
  ['Confidentialité et mentions légales', 'Privacy and legal', 'Politique, conditions et licences', 'Policy, terms and licenses', 'shield-checkmark-outline', '/legal'],
] as const;

export function MoreScreen() {
  const router = useRouter();
  const { tx } = useI18n();
  const { width } = useWindowDimensions();
  const compact = !Platform.isTV && width < 600;
  return <Screen navigation><ScrollView contentContainerStyle={[styles.container, { paddingHorizontal: compact ? layout.phoneGutter : spacing.xl }]}>
    <PageHeader subtitle={tx('Vos sources, vos préférences et les réglages de l’application.', 'Your sources, your preferences and the app settings.')} title={tx('Mon espace', 'My space')} />
    <View style={styles.list}>{destinations.map(([french, english, frenchDetail, englishDetail, icon, href], index) => { const label = tx(french, english); const detail = tx(frenchDetail, englishDetail); return <FocusableCard accessibilityLabel={`${label}, ${detail}`} accessibilityRole="button" autoFocus={index === 0} key={href} onPress={() => router.push(href as Href)} still style={styles.row}>
      <Ionicons color={colors.accent} name={icon} size={24} />
      <View style={styles.copy}><Text style={styles.label}>{label}</Text><Text numberOfLines={1} style={styles.detail}>{detail}</Text></View>
      <Ionicons color={colors.textMuted} name="chevron-forward" size={22} style={directionalIconStyle('chevron-forward')} />
    </FocusableCard>; })}</View>
  </ScrollView></Screen>;
}

const styles = StyleSheet.create({
  container: { gap: spacing.lg, paddingBottom: 96, paddingTop: Platform.isTV ? layout.tvSafeAreaVertical : spacing.md },
  list: { gap: spacing.xs, maxWidth: 880 },
  row: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, minHeight: Platform.isTV ? 72 : 64, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  copy: { flex: 1, minWidth: 0 },
  label: { color: colors.text, fontSize: textScale.body, fontWeight: '600' },
  detail: { color: colors.textMuted, fontSize: textScale.meta, marginTop: 2 },
});
