import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { Text } from '../components/NexusText';
import { FocusableCard } from '../components/FocusableCard';
import { LiveFilterSheet, LiveLogo, LiveModal, LiveStationCard, LiveStationSheet, type LiveFacetSection } from '../components/LiveCatalogUI';
import { ActionButton, EmptyState, FilterChip, SectionTitle } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { useI18n } from '../i18n';
import { LiveCatalogRepository, staleLiveCatalog, type LiveCatalog } from '../repositories/LiveCatalogRepository';
import { getDatabase } from '../storage/database';
import { preferences } from '../storage/preferences';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
import { contentThemeLabel, type ContentThemeId } from '../services/contentTaxonomy';
import { localizedCountryName, localizedLanguageName, localizePresentationName } from '../services/channelPresentation';
import { bestLiveVariant, filterLiveCatalog, liveFacets, type LiveFilters, type LiveStation, type LiveVariant } from '../services/liveCatalog';
import { colors, gradients, radii, spacing } from '../theme/tokens';
import { experience } from '../storage/experience';
import { rankLiveStations, recommendationLabel } from '../services/personalization';
import { useViewingConnection } from '../hooks/useViewingConnection';
import { LiveProgrammeRepository, type LiveProgrammeCard } from '../repositories/LiveProgrammeRepository';
import { LiveProgrammeRail } from '../components/LiveProgrammeRail';
import { LiveChannelEditor } from '../components/LiveChannelEditor';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';

const repository = new LiveCatalogRepository();
type Rail = { id: string; title: string; stations: LiveStation[]; filters: LiveFilters };
const EMPTY_STATIONS: LiveStation[] = [];

export function LiveCatalogScreen({ playlistId }: { playlistId?: string }) {
  const { language, tx } = useI18n();
  const router = useRouter();
  const params = useLocalSearchParams<{ theme?: string }>();
  const { width: windowWidth } = useWindowDimensions();
  const [width, setWidth] = useState(windowWidth);
  const [catalog, setCatalog] = useState<LiveCatalog | null>(staleLiveCatalog);
  // True until the first load ends: no empty-catalog frame before the focus effect starts loading.
  const [refreshing, setRefreshing] = useState(true);
  const [generation, setGeneration] = useState(0);
  const [error, setError] = useState(false);
  const [loadingStage, setLoadingStage] = useState('start');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [filters, setFilters] = useState<LiveFilters>({});
  const [browse, setBrowse] = useState(Boolean(playlistId));
  const [filterSheet, setFilterSheet] = useState<LiveFacetSection | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<LiveStation | null>(null);
  const [showInventory, setShowInventory] = useState(false);
  const [preferredLanguages, setPreferredLanguages] = useState<string[]>(preferences.getPreferredLanguages);
  const [preferredCountries, setPreferredCountries] = useState<string[]>(preferences.getPreferredCountries);
  const [choices, setChoices] = useState(experience.get);
  const [history, setHistory] = useState(experience.history);
  const [less, setLess] = useState(experience.less);
  const [programmes, setProgrammes] = useState<LiveProgrammeCard[]>([]);
  const connection = useViewingConnection(choices.dataMode);
  const listRef = useRef<FlatList<LiveStation>>(null);
  const padding = width < 600 ? 16 : 28;
  const columns = Math.max(1, Math.min(6, Math.floor((width - 2 * padding + 12) / (Platform.isTV ? 250 : 170))));
  const cardWidth = Math.max(100, Math.floor((width - 2 * padding - 12 * (columns - 1)) / columns));
  const railWidth = Platform.isTV ? 260 : Math.min(230, Math.max(160, width * 0.46));
  useEffect(() => subscribeCatalogInvalidation(() => setGeneration((value) => value + 1)), []);
  useFocusEffect(useCallback(() => {
    if (params.theme && ['sports', 'news', 'kids', 'cinema', 'documentary'].includes(params.theme)) {
      setFilters({ theme: params.theme as ContentThemeId }); setBrowse(true);
    }
  }, [params.theme]));
  useFocusEffect(useCallback(() => {
    let active = true;
    setPreferredLanguages(preferences.getPreferredLanguages());
    setPreferredCountries(preferences.getPreferredCountries());
    setChoices(experience.get()); setHistory(experience.history()); setLess(experience.less());
    setRefreshing(true);
    void repository.load(generation, (stage) => { if (active) setLoadingStage(stage); }).then((value) => { if (active) setLoadingStage('activity'); return repository.activity(value); }).then((value) => {
      if (active) { setCatalog(value); setError(false); }
    }).catch(() => { if (active) setError(true); }).finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [generation]));
  const stations = useMemo(() => playlistId
    ? filterLiveCatalog(catalog?.stations ?? EMPTY_STATIONS, { playlistId })
    : catalog?.stations ?? EMPTY_STATIONS, [catalog, playlistId]);
  const facets = useMemo(() => liveFacets(stations), [stations]);
  const sourceNames = useMemo(() => new Map(catalog?.sources.map((source) => [source.id, source.name]) ?? []), [catalog]);
  const activeFilters = useMemo(() => ({ ...filters, playlistId: playlistId ?? filters.playlistId, query: deferredQuery }), [filters, playlistId, deferredQuery]);
  const results = useMemo(() => filterLiveCatalog(stations, activeFilters), [stations, activeFilters]);
  const showGrid = browse || Boolean(query.trim()) || Object.values(filters).some(Boolean);
  const selected = selectedId ? results.find((station) => station.id === selectedId) ?? stations.find((station) => station.id === selectedId) : null;
  const recent = useMemo(() => filterLiveCatalog(stations, { recent: true }), [stations]);
  const favorites = useMemo(() => filterLiveCatalog(stations, { favorites: true }), [stations]);
  const recommendations = useMemo(() => rankLiveStations(stations, choices, history, less), [stations, choices, history, less]);
  const ranked = useMemo(() => recommendations.map((item) => item.station), [recommendations]);
  const suggestions = useMemo(() => ranked.filter((station) => !less.includes(station.id)), [ranked, less]);
  const hero = suggestions[0];
  useEffect(() => {
    let active = true;
    const refresh = () => void new LiveProgrammeRepository().now(suggestions).then((cards) => { if (active) setProgrammes(cards); }).catch(() => { if (active) setProgrammes([]); });
    refresh(); const timer = setInterval(refresh, 60_000);
    return () => { active = false; clearInterval(timer); };
  }, [suggestions]);
  const rails = useMemo<Rail[]>(() => [
    ...(recent.length ? [{ id: 'recent', title: tx('Retrouver votre direct', 'Return to your channels'), stations: recent, filters: { recent: true } }] : []),
    ...(favorites.length ? [{ id: 'favorites', title: tx('Vos chaînes favorites', 'Your favorite channels'), stations: favorites, filters: { favorites: true } }] : []),
    { id: 'for-you', title: tx('Pour vous · selon vos choix', 'For you · based on your choices'), stations: suggestions.slice(0, 24), filters: {} },
    ...facets.themes.map((facet) => ({ id: facet.value, title: contentThemeLabel(facet.value as ContentThemeId, language),
      stations: filterLiveCatalog(ranked, { theme: facet.value as ContentThemeId }), filters: { theme: facet.value as ContentThemeId } })),
  ], [recent, favorites, facets.themes, ranked, suggestions, language, tx]);
  const openCollection = (next: LiveFilters) => { setFilters(next); setQuery(''); setBrowse(true); };
  const play = (variant: LiveVariant) => {
    setSelectedId(null);
    preferences.setLastFocusedChannel(variant.playlistId, variant.id);
    router.push({ pathname: '/player/[channelId]', params: { channelId: variant.id } });
  };
  const toggleFavorite = async () => {
    if (!selected) return;
    const favorite = !selected.isFavorite;
    const db = await getDatabase();
    const ids = selected.variants.map((variant) => variant.id);
    // One station may have hundreds of fallback streams. Keep within SQLite's
    // binding limit while committing the entire favorite operation atomically.
    await db.withExclusiveTransactionAsync(async (db) => {
      for (let offset = 0; offset < ids.length; offset += 500) {
        const chunk = ids.slice(offset, offset + 500);
        await db.runAsync(`UPDATE channels SET is_favorite = ? WHERE id IN (${chunk.map(() => '?').join(',')})`, favorite ? 1 : 0, ...chunk);
      }
    });
    const changes = new Set(ids);
    setCatalog((value) => value && ({ ...value, stations: value.stations.map((station) => {
      if (station.id !== selected.id) return station;
      const variants = station.variants.map((variant) => changes.has(variant.id) ? { ...variant, isFavorite: favorite } : variant);
      return { ...station, variants, isFavorite: variants.some((variant) => variant.isFavorite) };
    }) }));
  };
  const activeEntries = ([
    ['theme', filters.theme && contentThemeLabel(filters.theme, language)], ['network', filters.network],
    ['country', filters.country && localizedCountryName(filters.country, language)],
    ['language', filters.language && localizedLanguageName(filters.language, language)],
    ['quality', filters.quality?.toUpperCase()], ['playlistId', filters.playlistId && (sourceNames.get(filters.playlistId) ?? filters.playlistId)],
    ['category', filters.category], ['favorites', filters.favorites && tx('Favoris', 'Favorites')],
    ['recent', filters.recent && tx('Récentes', 'Recent')],
  ] as [keyof LiveFilters, string | false | undefined][]).filter((entry): entry is [keyof LiveFilters, string] => typeof entry[1] === 'string' && Boolean(entry[1]));
  const removeFilter = (key: keyof LiveFilters) => setFilters(value => { const next = { ...value }; delete next[key]; return next; });
  const formatCount = (value: number) => value.toLocaleString(language === 'fr' ? 'fr-FR' : 'en-US');

  const discoveryHeader = <View style={styles.discovery}>
    {hero && <View style={[styles.hero, width >= 700 && styles.wideHero]}>
      <LinearGradient colors={gradients.artwork} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={styles.heroCopy}>
      <Text style={styles.heroEyebrow}>{tx('VOTRE RENDEZ-VOUS EN DIRECT', 'YOUR LIVE DESTINATION')}</Text>
      <View style={styles.heroHeading}><LiveLogo name={hero.name} uri={hero.logoUrl} /><View style={styles.heroCopy}><Text style={styles.live}>{tx('● EN DIRECT', '● LIVE')}</Text><Text numberOfLines={2} style={styles.heroTitle}>{localizePresentationName(hero.name, language)}</Text></View></View>
      <Text style={styles.subtitle}>{[hero.network, hero.country ? localizedCountryName(hero.country, language) : null].filter(Boolean).join(' · ')}</Text>
      <Text style={styles.subtitle}>{recommendationLabel(recommendations[0]?.reason ?? 'discovery', language)}</Text>
      <FocusableCard accessibilityRole="button" accessibilityLabel={tx('Moins de suggestions de cette chaîne', 'Suggest this channel less often')} onPress={() => { experience.lessOften(hero.id); setLess(experience.less()); }} style={styles.feedback}><Text style={styles.subtitle}>{tx('Moins de suggestions comme celle-ci', 'Fewer suggestions like this')}</Text></FocusableCard>
      </View>
      <View style={[styles.actions, width >= 700 && styles.heroActions]}><ActionButton icon="play" label={tx('Regarder', 'Watch')} onPress={() => play(bestLiveVariant(hero, preferredLanguages, connection.mode, liveCatalogPreferences.health()))} /><ActionButton icon="options-outline" label={tx('Choisir une version', 'Choose a version')} onPress={() => setSelectedId(hero.id)} variant="secondary" /></View>
    </View>}
    <LiveProgrammeRail cards={programmes} width={railWidth + 30} onPlay={(card) => { const station = stations.find((item) => item.id === card.stationId); if (station) play(bestLiveVariant(station, preferredLanguages, connection.mode, liveCatalogPreferences.health())); }} />
    {!!facets.themes.length && <View style={styles.section}><SectionTitle>{tx('Qu’avez-vous envie de regarder ?', 'What would you like to watch?')}</SectionTitle><FlatList horizontal data={[...facets.themes].sort((a, b) => Number(b.value === 'sports') - Number(a.value === 'sports') || b.count - a.count)} keyExtractor={(item) => item.value} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontal} renderItem={({ item }) => <FocusableCard accessibilityRole="button" onPress={() => openCollection({ theme: item.value as ContentThemeId })} style={[styles.interest, { width: railWidth }]}><Ionicons name={item.value === 'sports' ? 'football-outline' : item.value === 'news' ? 'newspaper-outline' : item.value === 'kids' ? 'happy-outline' : item.value === 'cinema' ? 'film-outline' : 'tv-outline'} size={25} color={colors.accent} /><Text style={styles.collectionTitle}>{contentThemeLabel(item.value as ContentThemeId, language)}</Text><Text style={styles.subtitle}>{tx(`${formatCount(item.count)} chaînes`, `${formatCount(item.count)} channels`)}</Text></FocusableCard>} /></View>}
    {!!facets.networks.length && <View style={styles.section}><SectionTitle action={<ActionButton variant="secondary" label={tx('Tous les groupes', 'All networks')} onPress={() => setFilterSheet('networks')} />}>{tx('Vos groupes de chaînes', 'Your channel networks')}</SectionTitle>
      <FlatList data={facets.networks} horizontal keyExtractor={(item) => item.value} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontal} renderItem={({ item }) => <FocusableCard accessibilityRole="button" onPress={() => openCollection({ network: item.value })} style={[styles.collection, { width: railWidth }]}><Ionicons name="layers-outline" color={colors.accent} size={27} /><Text style={styles.collectionTitle}>{item.value}</Text><Text style={styles.subtitle}>{tx(`${formatCount(item.count)} chaînes`, `${formatCount(item.count)} channels`)}</Text></FocusableCard>} />
    </View>}
    {!!facets.countries.length && <View style={styles.section}><SectionTitle action={<ActionButton variant="secondary" label={tx('Tous les pays', 'All countries')} onPress={() => setFilterSheet('countries')} />}>{tx('Le monde à votre portée', 'The world within reach')}</SectionTitle>
      <FlatList data={[...facets.countries].sort((a, b) => Number(preferredCountries.includes(b.value)) - Number(preferredCountries.includes(a.value)))} horizontal keyExtractor={(item) => item.value} contentContainerStyle={styles.horizontal} showsHorizontalScrollIndicator={false} renderItem={({ item }) => <FocusableCard accessibilityRole="button" onPress={() => openCollection({ country: item.value })} style={[styles.country, { width: railWidth }]}><Ionicons name="globe-outline" color={colors.accentStrong} size={22} /><Text style={styles.collectionTitle}>{localizedCountryName(item.value, language)}</Text><Text style={styles.subtitle}>{tx(`${formatCount(item.count)} chaînes`, `${formatCount(item.count)} channels`)}</Text></FocusableCard>} />
    </View>}
  </View>;

  return <Screen navigation><View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.root}>
    <View style={[styles.top, { paddingHorizontal: padding }]}>
      <View style={styles.titleRow}><View style={styles.titleCopy}><Text style={styles.eyebrow}>{tx('VOTRE TÉLÉVISION', 'YOUR TELEVISION')}</Text><Text style={styles.title}>{playlistId ? sourceNames.get(playlistId) ?? tx('Chaînes', 'Channels') : tx('Le direct, à votre façon', 'Live TV, your way')}</Text></View><ActionButton accessibilityLabel={tx('Vérifier les chaînes importées', 'Check imported channels')} icon="information-circle-outline" label={tx('Catalogue', 'Catalog')} variant="secondary" onPress={() => setShowInventory(true)} /></View>
      <View style={styles.searchRow}><TextInput accessibilityLabel={tx('Rechercher dans toutes les chaînes', 'Search all channels')} autoCorrect={false} autoCapitalize="none" placeholder={tx('beIN, Canal+, Algérie, sport arabe…', 'beIN, Canal+, Algeria, sports in Arabic…')} placeholderTextColor={colors.textMuted} style={styles.search} value={query} onChangeText={setQuery} /><ActionButton icon="options-outline" label={tx('Filtres', 'Filters')} variant="secondary" onPress={() => setFilterSheet('themes')} /></View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontal} style={styles.toolbar}>
        <FilterChip active={!showGrid} label={tx('Regarder', 'Watch')} onPress={() => { setBrowse(false); setFilters({}); setQuery(''); }} />
        <FilterChip active={showGrid} label={tx('Explorer', 'Explore')} onPress={() => openCollection({})} />
        <FilterChip active={Boolean(filters.favorites)} label={tx('Favoris', 'Favorites')} onPress={() => openCollection({ favorites: true })} />
        <FilterChip active={false} label={tx('Guide TV', 'TV guide')} onPress={() => router.navigate('/(tabs)/guide')} />
      </ScrollView>
      {connection.offline && <Text accessibilityRole="alert" style={styles.subtitle}>{tx('Hors ligne · catalogue enregistré disponible. La lecture nécessite une connexion.', 'Offline · saved catalog available. Playback requires a connection.')}</Text>}
      {error && <View accessibilityRole="alert" style={styles.errorRow}><Text style={styles.error}>{tx('Actualisation impossible. Le dernier catalogue reste disponible.', 'Unable to refresh. Your last catalog remains available.')}</Text><ActionButton variant="secondary" label={tx('Réessayer', 'Retry')} onPress={() => setGeneration((value) => value + 1)} /></View>}
    </View>
    {/* A catalog without channels kept while it reloads (a source just imported) is not an empty TV. */}
    {!catalog || (refreshing && stations.length === 0) ? <View style={styles.loading}><ActivityIndicator color={colors.accent} /><Text style={styles.subtitle}>{loadingStage === 'sources' ? tx('Lecture de vos sources…', 'Reading your sources…') : loadingStage === 'channels' ? tx('Chargement de vos chaînes…', 'Loading your channels…') : loadingStage === 'activity' ? tx('Préparation de vos favoris…', 'Preparing your favorites…') : tx('Organisation de votre télévision…', 'Organizing your television…')}</Text></View>
      : stations.length === 0 ? <EmptyState title={tx('Votre télévision commence ici', 'Your television starts here')} detail={tx('Ajoutez une source contenant des chaînes ou essayez le mode démonstration.', 'Add a source with channels or try demo mode.')} action={<ActionButton label={tx('Ajouter une source', 'Add a source')} onPress={() => router.push('/add-playlist')} />} />
        : showGrid ? <FlatList ref={listRef} key={`grid:${columns}`} data={results} numColumns={columns} keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={[styles.grid, { paddingHorizontal: padding }]} columnWrapperStyle={columns > 1 ? styles.gridRow : undefined}
          initialNumToRender={12} maxToRenderPerBatch={12} windowSize={5} extraData={selectedId}
          ListHeaderComponent={<View style={styles.resultHeader}><View style={styles.resultRow}><Text accessibilityLiveRegion="polite" style={styles.resultCount}>{tx(`${formatCount(results.length)} chaînes`, `${formatCount(results.length)} channels`)}</Text>{refreshing && <ActivityIndicator color={colors.accent} size="small" />}</View>{activeEntries.length > 0 && <View style={styles.resultRow}>{activeEntries.map(([key, label]) => <FilterChip key={key} active label={tx(`Retirer : ${label}`, `Remove: ${label}`)} onPress={() => removeFilter(key)} />)}<ActionButton label={tx('Tout effacer', 'Clear all')} variant="secondary" onPress={() => { setFilters({}); setQuery(''); }} /></View>}</View>}
          ListEmptyComponent={<EmptyState title={tx('Aucune chaîne pour ces critères', 'No channels match these filters')} detail={tx('Essayez un autre nom ou retirez les filtres. Votre catalogue complet reste accessible.', 'Try another name or remove filters. Your complete catalog remains accessible.')} action={<ActionButton label={tx('Afficher toutes les chaînes', 'Show all channels')} onPress={() => { setFilters({}); setQuery(''); }} />} />}
          renderItem={({ item }) => <LiveStationCard station={item} width={cardWidth} onPress={() => setSelectedId(item.id)} />} />
          : <FlatList key="editorial" data={rails} keyExtractor={(item) => item.id} contentContainerStyle={[styles.editorial, { paddingHorizontal: padding }]} initialNumToRender={2} maxToRenderPerBatch={2} windowSize={3} ListHeaderComponent={discoveryHeader} renderItem={({ item }) => <View style={styles.section}><SectionTitle action={<ActionButton label={tx(`Tout voir (${formatCount(item.stations.length)})`, `View all (${formatCount(item.stations.length)})`)} variant="secondary" onPress={() => openCollection(item.filters)} />}>{item.title}</SectionTitle><FlatList horizontal data={item.stations.slice(0, 12)} keyExtractor={(station) => station.id} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontal} renderItem={({ item: station }) => <LiveStationCard station={station} width={railWidth} onPress={() => setSelectedId(station.id)} />} /></View>} />}
    {filterSheet && <LiveFilterSheet stations={stations} facets={facets} filters={activeFilters} initialSection={filterSheet} sourceNames={sourceNames} onChange={(value) => { const next = { ...value }; delete next.query; setFilters(next); setBrowse(true); }} onClose={() => setFilterSheet(null)} />}
    {selected && <LiveStationSheet key={selected.id} station={selected} preferredLanguages={preferredLanguages} qualityMode={connection.mode} onClose={() => setSelectedId(null)} onPlay={play} onFavorite={toggleFavorite} onCustomize={() => { setEditing(selected); setSelectedId(null); }} />}
    {editing && <LiveChannelEditor station={editing} countries={facets.countries.map(item => item.value)} languages={facets.languages.map(item => item.value)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setGeneration(value => value + 1); }} />}
    {showInventory && <LiveModal title={tx('Votre catalogue, en toute transparence', 'Your catalog, clearly counted')} onClose={() => setShowInventory(false)}><ScrollView contentContainerStyle={styles.section}><Text style={styles.collectionTitle}>{tx(`${formatCount(stations.length)} chaînes regroupées`, `${formatCount(stations.length)} grouped channels`)}</Text><Text style={styles.subtitle}>{tx('Les versions de qualité et de langue sont regroupées. Aucun flux importé n’est supprimé par ce classement. Les pays et langues non précisés restent accessibles dans Toutes les chaînes.', 'Quality and language variants are grouped. No imported stream is removed by this organization. Channels with unspecified countries or languages remain accessible in All channels.')}</Text>{catalog?.sources.filter((source) => !playlistId || source.id === playlistId).map((source) => <View key={source.id} style={styles.inventorySource}><Text style={styles.collectionTitle}>{source.name}</Text><Text style={styles.subtitle}>{tx(`${formatCount(source.imported)} flux en base · ${formatCount(source.expected)} annoncés lors du dernier import`, `${formatCount(source.imported)} stored streams · ${formatCount(source.expected)} reported during last import`)}</Text>{source.imported !== source.expected && <Text style={styles.error}>{tx('Écart détecté : actualisez cette source depuis la bibliothèque.', 'Count mismatch: refresh this source from the library.')}</Text>}</View>)}<Text style={styles.subtitle}>{tx('Une chaîne reste introuvable ? Actualisez la source dans Bibliothèque et vérifiez ses dossiers fournisseur. Une chaîne absente du fournisseur ne peut pas être ajoutée automatiquement.', 'Still missing a channel? Refresh the source in Library and check its provider folders. A channel absent from the provider cannot be added automatically.')}</Text><ActionButton label={tx('Gérer et actualiser mes sources', 'Manage and refresh my sources')} onPress={() => { setShowInventory(false); router.push('/(tabs)/library'); }} /></ScrollView></LiveModal>}
  </View></Screen>;
}

const styles = StyleSheet.create({
  root: { flex: 1, minWidth: 0 }, top: { paddingTop: 14, gap: 10, paddingBottom: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between' }, titleCopy: { flex: 1, minWidth: 180 },
  eyebrow: { color: colors.accent, fontSize: 10, fontWeight: '900', letterSpacing: 1.5 },
  title: { color: colors.text, fontSize: Platform.isTV ? 36 : 25, fontWeight: '900', marginTop: 4 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  search: { flex: 1, minWidth: 0, minHeight: 48, borderRadius: radii.md, backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderWidth: 1, color: colors.text, fontSize: 16, padding: 12 },
  toolbar: { flexGrow: 0, minHeight: 50, maxHeight: 80 }, horizontal: { gap: 12, padding: 4 },
  editorial: { paddingTop: 8, paddingBottom: 110, gap: 28 }, discovery: { gap: 28, marginBottom: 28 },
  section: { gap: 14 }, hero: { padding: Platform.isTV ? 32 : 20, gap: 12, overflow: 'hidden' },
  wideHero: { flexDirection: 'row', alignItems: 'center', gap: 24, padding: 24 },
  heroCopy: { flex: 1, minWidth: 0, gap: 8 }, heroActions: { flexDirection: 'column', maxWidth: 290 },
  feedback: { alignSelf: 'flex-start', backgroundColor: 'transparent', borderColor: 'transparent', minHeight: 48, justifyContent: 'center', paddingHorizontal: 0, paddingVertical: 8 },
  heroHeading: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  heroEyebrow: { color: colors.accentStrong, fontSize: 11, fontWeight: '900', letterSpacing: 1.5, marginTop: 8 },
  heroTitle: { color: colors.text, fontSize: Platform.isTV ? 36 : 30, fontWeight: '900' },
  live: { color: colors.live, fontSize: 12, fontWeight: '900' },
  subtitle: { color: colors.textMuted, fontSize: 14, lineHeight: 21, flexShrink: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 },
  collection: { gap: 12, minHeight: 150, justifyContent: 'center', padding: 18 }, collectionTitle: { color: colors.text, fontSize: 18, fontWeight: '800' },
  interest: { gap: 8, minHeight: 130, padding: 16, backgroundColor: colors.surfaceRaised },
  country: { gap: 8, minHeight: 130, padding: 16 },
  grid: { gap: 12, paddingBottom: 110, paddingTop: 4 }, gridRow: { gap: 12 },
  resultHeader: { gap: 8, marginBottom: 8 }, resultRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  resultCount: { color: colors.text, fontSize: 17, fontWeight: '800' },
  errorRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center' }, error: { color: colors.danger, fontSize: 13, flexShrink: 1 },
  loading: { flex: 1, gap: spacing.md, alignItems: 'center', justifyContent: 'center' },
  inventorySource: { padding: 16, gap: 8, borderRadius: radii.md, backgroundColor: colors.surfaceRaised },
});
