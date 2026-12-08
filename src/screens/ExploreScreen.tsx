import Ionicons from '@expo/vector-icons/Ionicons';
import { useScreenSize } from '../theme/screen';
import { type Href, useRouter } from 'expo-router';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/NexusText';
import { FocusableCard } from '../components/FocusableCard';
import { ActionButton, PageHeader } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { SearchShortcut } from '../components/SearchShortcut';
import { useI18n, directionalIconStyle } from '../i18n';
import { colors, typography } from '../theme/tokens';
const textScale = Platform.isTV ? typography.tv : typography.mobile;

export function ExploreScreen() {
  const { tx } = useI18n();
  const router = useRouter();
  const { compact } = useScreenSize();
  const destinations = [
    { title: tx('Films', 'Movies'), detail: tx('Genres, découvertes et ajouts récents', 'Genres, discoveries and recent additions'), icon: 'film-outline', path: '/(tabs)/movies' },
    { title: tx('Séries', 'Series'), detail: tx('Vos histoires, saison après saison', 'Your stories, season after season'), icon: 'albums-outline', path: '/(tabs)/series' },
    { title: tx('Sports en direct', 'Live sports'), detail: tx('Croisez sport, langue et groupe de chaînes', 'Combine sports, language and channel networks'), icon: 'football-outline', path: '/(tabs)/live?theme=sports' },
    { title: tx('Guide TV', 'TV guide'), detail: tx('Ce qui passe maintenant et ensuite, chaîne par chaîne', 'What is on now and next, channel by channel'), icon: 'calendar-outline', path: '/(tabs)/guide' },
  ] as const;
  return <Screen navigation><ScrollView contentContainerStyle={styles.container}>
    <PageHeader eyebrow={tx('À VOTRE FAÇON', 'YOUR WAY')} title={tx('Films & Séries', 'Movies & Series')} subtitle={tx('Une envie, un univers. Retrouvez tout votre catalogue sans filtre imposé.', 'Find your next watch. Your entire catalog, with no imposed filters.')} action={<SearchShortcut />} />
    <View style={styles.grid}>{destinations.map((item) => <FocusableCard key={item.path} accessibilityRole="button" accessibilityLabel={item.title} onPress={() => router.push(item.path as Href)} style={[styles.card, { width: compact ? '100%' : '47%' }]}><Ionicons name={item.icon} size={36} color={colors.accent} /><Text style={styles.title}>{item.title}</Text><Text style={styles.detail}>{item.detail}</Text><Ionicons name="arrow-forward" size={24} color={colors.text} style={directionalIconStyle('arrow-forward')} /></FocusableCard>)}</View>
    <ActionButton icon="sparkles-outline" label={tx('Personnaliser mon univers', 'Personalize my world')} onPress={() => router.push('/(tabs)/content-preferences')} />
    <ActionButton icon="library-outline" variant="secondary" label={tx('Gérer mes sources', 'Manage my sources')} onPress={() => router.push('/(tabs)/library')} />
  </ScrollView></Screen>;
}
const styles = StyleSheet.create({ container: { padding: 20, paddingBottom: 112, gap: 24 }, grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 }, card: { padding: 24, gap: 14, minHeight: 190, backgroundColor: colors.surfaceRaised }, title: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' }, detail: { color: colors.textMuted, fontSize: textScale.label, lineHeight: 22 } });
