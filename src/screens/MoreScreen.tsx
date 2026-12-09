import { useScreenSize } from '../theme/screen';
import { type Href, useRouter } from 'expo-router';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Screen } from '../components/Screen';
import { AppBar, ListRow, type IconName } from '../components/ui';
import { useRailLayout } from '../hooks/useRailLayout';
import { layout, spacing } from '../theme/tokens';
import { useI18n } from '../i18n';

// Each place: French and English names, then what is found there. Ma liste and Recherche are tabs (and
// rail entries on TV), so they are not repeated here.
const destinations: readonly [string, string, string, string, IconName, string][] = [
  ['Mon univers', 'My world', 'Pays, langues et thèmes mis en avant', 'Countries, languages and themes put first', 'sparkles-outline', '/(tabs)/content-preferences'],
  ['Sources', 'Sources', 'Vos listes M3U et comptes Xtream', 'Your M3U lists and Xtream accounts', 'server-outline', '/(tabs)/library'],
  ['Réglages', 'Settings', 'Langue, affichage et accessibilité', 'Language, display and accessibility', 'settings-outline', '/(tabs)/settings'],
  ['Guide TV', 'TV guide', 'Les programmes des chaînes, heure par heure', 'Channel programmes, hour by hour', 'calendar-outline', '/(tabs)/guide'],
  ['Confidentialité et mentions légales', 'Privacy and legal', 'Politique, conditions et licences', 'Policy, terms and licenses', 'shield-checkmark-outline', '/legal'],
];

/** Profile: sources, preferences and settings, opened from the avatar at the top of Home on phones. */
export function MoreScreen() {
  const router = useRouter();
  const { tx } = useI18n();
  const { gutter } = useScreenSize();
  const rail = useRailLayout();
  const back = () => { if (router.canGoBack()) router.back(); else router.navigate('/(tabs)'); };
  return <Screen navigation>
    <AppBar onBack={rail ? undefined : back} title={tx('Profil', 'Profile')} />
    <ScrollView contentContainerStyle={[styles.container, { paddingHorizontal: gutter }]}>
      <View style={styles.list}>{destinations.map(([french, english, frenchDetail, englishDetail, icon, href], index) =>
        <ListRow autoFocus={Platform.isTV && index === 0} chevron icon={icon} key={href} onPress={() => router.push(href as Href)} subtitle={tx(frenchDetail, englishDetail)} testID={`profile-${href}`} title={tx(french, english)} />)}</View>
    </ScrollView>
  </Screen>;
}

const styles = StyleSheet.create({
  container: { paddingBottom: 96, paddingTop: Platform.isTV ? layout.tvSafeAreaVertical : spacing.sm },
  list: { gap: spacing.xs, maxWidth: 880 },
});
