import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Platform, SectionList, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { Text } from '../components/NexusText';
import { FocusableCard } from '../components/FocusableCard';
import { EmptyState, LoadingSkeleton, PageHeader } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { DiscoveryRepository, type SearchResult } from '../repositories/DiscoveryRepository';
import { colors, radii, spacing } from '../theme/tokens';
import { useI18n } from '../i18n';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
import { latestOnly } from '../utils/latestOnly';

const repository = new DiscoveryRepository();
export function SearchScreen() {
  const { tx } = useI18n();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const compact = !Platform.isTV && width < 600;
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [revision,setRevision]=useState(0);
  // One search at a time: words typed during a search replace each other, only the last one runs.
  const search = useMemo(() => latestOnly((text: string) => repository.search(text)), []);
  useEffect(()=>subscribeCatalogInvalidation(()=>setRevision(v=>v+1)),[]);
  useEffect(() => {
    if (query.trim().length < 2) return;
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true); setError(false);
      void search(query.trim()).then((items) => { if (active && items) setResults(items); })
        .catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    }, 220);
    return () => { active = false; clearTimeout(timer); };
  }, [query,revision,search]);
  const changeQuery = (value: string) => { setQuery(value); if (value.trim().length < 2) { setResults([]); setLoading(false); } };
  const openResult = (item: SearchResult) => {
    if (item.kind === 'programme') router.push('/(tabs)/guide');
    if (item.kind === 'channel') router.push({ pathname: '/player/[channelId]', params: { channelId: item.id } });
    if (item.kind === 'episode') router.push({ pathname: '/watch/episode/[id]', params: { id: item.id } });
    if (item.kind === 'movie' || item.kind === 'series') router.push({ pathname: '/media/[kind]/[id]', params: { kind: item.kind, id: item.id } });
  };
  const labels: Record<SearchResult['kind'], string> = { channel: tx('Chaînes', 'Channels'), programme: tx('Programmes', 'Programs'), movie: tx('Films', 'Movies'), series: tx('Séries', 'Series'), episode: tx('Épisodes', 'Episodes') };
  const sections = (Object.keys(labels) as SearchResult['kind'][]).map((kind) => ({ title: labels[kind], data: results.filter((x) => x.kind === kind) })).filter((x) => x.data.length);
  return <Screen navigation><View style={[styles.container, compact && styles.containerCompact]}>
    <PageHeader eyebrow={tx('EXPLORER', 'EXPLORE')} title={tx('Recherche universelle', 'Universal search')} subtitle={tx('Cherchez naturellement par titre, sport, langue, pays, genre ou qualité.', 'Search naturally by title, sport, language, country, genre or quality.')} />
    <TextInput accessibilityLabel={tx('Rechercher', 'Search')} autoFocus autoCapitalize="none" autoCorrect={false} onChangeText={changeQuery} placeholder={tx('Ex. football arabe, thriller français, 4K…', 'E.g. Arabic football, French thriller, 4K…')} placeholderTextColor={colors.textMuted} style={styles.input} value={query} />
    {error && <Text accessibilityRole="alert" style={styles.subtitle}>{tx('Recherche indisponible. Modifiez votre recherche pour réessayer.', 'Search unavailable. Edit your search to retry.')}</Text>}
    {loading ? <LoadingSkeleton /> : query.trim().length < 2 ? <EmptyState icon="search-outline" title={tx('Que souhaitez-vous regarder ?', 'What would you like to watch?')} detail={tx('Saisissez au moins deux caractères pour lancer la recherche.', 'Enter at least two characters to start searching.')} /> : sections.length === 0 ? <EmptyState icon="search-outline" title={tx('Aucun résultat', 'No results')} detail={tx('Essayez un titre plus court ou vérifiez vos sources.', 'Try a shorter title or check your sources.')} /> : <SectionList contentContainerStyle={styles.list} sections={sections} keyExtractor={(x) => `${x.kind}:${x.id}`} renderSectionHeader={({ section }) => <Text style={styles.section}>{section.title}</Text>} renderItem={({ item }) => <FocusableCard onPress={() => openResult(item)} style={styles.result}><Text style={styles.resultTitle}>{item.title}</Text>{item.subtitle && <Text numberOfLines={1} style={styles.subtitle}>{item.subtitle}</Text>}</FocusableCard>} />}
  </View></Screen>;
}
const styles = StyleSheet.create({ container: { flex: 1, gap: spacing.lg, padding: spacing.xl }, containerCompact: { gap: spacing.md, padding: 20 }, input: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, color: colors.text, fontSize: 18, minHeight: 58, paddingHorizontal: spacing.lg }, list: { gap: spacing.sm, paddingBottom: 96 }, section: { backgroundColor: 'rgba(11,13,18,0.9)', color: colors.accentStrong, fontSize: 18, fontWeight: '900', paddingVertical: spacing.md }, result: { minHeight: 72 }, resultTitle: { color: colors.text, fontSize: 17, fontWeight: '800' }, subtitle: { color: colors.textMuted, fontSize: 13, marginTop: spacing.xs } });
