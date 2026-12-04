import { useFocusEffect, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { Text } from '../components/NexusText';
import { MediaPoster } from '../components/MediaCards';
import { ActionButton, ContentRail, EmptyState, FilterChip, LoadingSkeleton, PageHeader, Panel } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { cachedOverview, CatalogRepository, staleOverview, type CatalogCard, type CatalogFilter, type CatalogGroup, type CatalogKind, type CatalogOverview } from '../repositories/CatalogRepository';
import { WatchProgressRepository, type ContinueWatchingItem } from '../repositories/WatchProgressRepository';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
import { colors, layout, radii, spacing } from '../theme/tokens';
import { useI18n } from '../i18n';
import { preferences } from '../storage/preferences';
import { CatalogTools } from '../components/CatalogTools';
import { HeroCarousel, PlatformTile, type HeroSlide } from '../components/Showcase';
import { latestOnly } from '../utils/latestOnly';

const repository = new CatalogRepository();
const progressRepository = new WatchProgressRepository();
const PAGE_SIZE = 48;
type Browse = { title: string; filter: CatalogFilter };

function Poster({ item, width, kind }: { item: CatalogCard; width: number; kind: CatalogKind }) {
  const router = useRouter();
  const { tx } = useI18n();
  const meta = [item.year, item.rating ? `★ ${item.rating.toFixed(1)}` : null].filter(Boolean).join(' · ') || (kind === 'series' ? tx('Série', 'Series') : tx('Film', 'Movie'));
  return <MediaPoster badge={item.available === 0 ? tx('Indisponible', 'Unavailable') : item.genre?.split(/[,/]/)[0]?.trim()} imageUrl={item.posterUrl} meta={meta} onPress={() => { if (item.available !== 0) router.push({ pathname: '/media/[kind]/[id]', params: { kind, id: item.id } }); }} title={item.name} width={width} />;
}

const CategoryRail = memo(function CategoryRail({ group, kind, width, onBrowse }: { group: CatalogGroup; kind: CatalogKind; width: number; onBrowse: (browse: Browse) => void }) {
  const { tx } = useI18n();
  return <View style={styles.section}>
    <View style={styles.sectionHeading}><View style={styles.groupHeading}><Text style={styles.groupTitle}>{group.name} · {group.count}</Text>{group.preferred && <Text style={styles.forYou}>{tx('★ POUR VOUS', '★ FOR YOU')}</Text>}</View><ActionButton label={tx('Tout voir', 'See all')} variant="secondary" onPress={() => onBrowse({ title: group.name, filter: { categoryIds: group.categoryIds } })} /></View>
    <FlatList horizontal data={group.preview} initialNumToRender={4} maxToRenderPerBatch={4} windowSize={3} keyExtractor={(item) => item.id} contentContainerStyle={styles.horizontal} renderItem={({ item }) => <Poster item={item} kind={kind} width={width} />} />
  </View>;
});

function CatalogGrid({ kind, filter, columns, width }: { kind: CatalogKind; filter: CatalogFilter; columns: number; width: number }) {
  const { tx } = useI18n();
  const [items, setItems] = useState<CatalogCard[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  // One read at a time, newest first: a page read typing has made stale never starts.
  const read = useMemo(() => latestOnly((next: CatalogFilter, offset: number) => repository.page(kind, next, offset, PAGE_SIZE)), [kind]);
  // Each filter is a generation: results of an older one are dropped, and a next page is only read
  // once the first page of the current one is shown.
  const generation = useRef(0);
  const shown = useRef(-1);
  const busy = useRef(false);
  const fetchPage = useCallback(async (offset: number) => {
    const current = generation.current;
    if (offset && (busy.current || shown.current !== current)) return;
    busy.current = true;
    setLoading(true);
    setError(false);
    try {
      const page = await read(filter, offset);
      if (!page || current !== generation.current) return;
      shown.current = current;
      setItems((items) => offset ? [...items, ...page.items] : page.items);
      setTotal(page.total);
    } catch { if (current === generation.current) setError(true); }
    finally { if (current === generation.current) { busy.current = false; setLoading(false); } }
  }, [filter, read]);
  useEffect(() => {
    // A new filter retires the reads of the former one (their results arrive and are dropped).
    generation.current++;
    busy.current = false;
    const timer = setTimeout(() => { void fetchPage(0); }, filter.query ? 220 : 0);
    return () => clearTimeout(timer);
  }, [fetchPage, filter.query]);
  return <FlatList key={columns} data={items} numColumns={columns} keyExtractor={(item) => item.id} renderItem={({ item }) => <Poster item={item} kind={kind} width={width} />} columnWrapperStyle={styles.horizontal} contentContainerStyle={styles.grid} initialNumToRender={12} maxToRenderPerBatch={8} windowSize={5}
    ListHeaderComponent={<Text style={styles.muted}>{tx(`${total} titres · ${items.length} affichés`, `${total} titles · ${items.length} shown`)}</Text>}
    ListEmptyComponent={!loading && !error ? <EmptyState title={tx('Aucun résultat', 'No results')} detail={tx('Essayez un autre titre ou une autre catégorie.', 'Try another title or category.')} /> : null}
    onEndReached={() => { if (!error && items.length < total) void fetchPage(items.length); }} onEndReachedThreshold={0.5}
    ListFooterComponent={error ? <ActionButton label={tx('Réessayer', 'Try again')} onPress={() => void fetchPage(items.length)} /> : loading ? <ActivityIndicator color={colors.accentStrong} /> : null} />;
}

export function CatalogScreen({ kind }: { kind: CatalogKind }) {
  const { language, tx } = useI18n();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const compact = !Platform.isTV && width < 600;
  const columns = Platform.isTV ? 5 : width >= 1000 ? 4 : width >= 700 ? 3 : 2;
  const gutter = compact ? layout.phoneGutter : spacing.xl;
  const cardWidth = Math.max(80, Math.floor((width - (Platform.isTV ? layout.tvSidebarCollapsed : 0) - gutter * 2 - spacing.sm * (columns - 1)) / columns));
  const railWidth = Platform.isTV ? 210 : compact ? 145 : 180;
  const [overview, setOverview] = useState<CatalogOverview | null>(() => staleOverview(kind));
  const [revision, setRevision] = useState('');
  const [favorites, setFavorites] = useState<CatalogCard[]>([]);
  const [continuing, setContinuing] = useState<ContinueWatchingItem[]>([]);
  const [query, setQuery] = useState('');
  const [browse, setBrowse] = useState<Browse | null>(null);
  const [tools, setTools] = useState(false);
  const [error, setError] = useState(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      try {
        const presentation = { categoryLabelOverrides: preferences.getCategoryLabelOverrides(), preferredCountries: preferences.getPreferredCountries(), preferredThemes: preferences.getPreferredThemes(), showRawCategories: preferences.getShowRawCategories() };
        const version = `${await repository.revision()}:${language}:${JSON.stringify(presentation)}`;
        const [catalog, saved, progress] = await Promise.all([
          cachedOverview(repository, kind, version, presentation), repository.page(kind, { favorites: true }, 0, 18), progressRepository.continueWatching(40),
        ]);
        if (!active || request !== generation) return;
        setOverview(catalog); setRevision(version); setFavorites(saved.items);
        setContinuing(progress.filter((entry) => entry.mediaKind === (kind === 'movie' ? 'movie' : 'episode')));
        setError(false);
      } catch { if (active && request === generation) setError(true); }
    };
    void refresh();
    const unsubscribe = subscribeCatalogInvalidation(() => { void refresh(); });
    return () => { active = false; unsubscribe(); };
  }, [kind, language]));

  const filter = useMemo(() => ({ ...browse?.filter, query: query.trim() }), [browse, query]);
  const selectBrowse = useCallback((next: Browse) => setBrowse(next), []);
  const showGrid = Boolean(browse || query.trim());
  const recentTitle = kind === 'movie' ? tx('Films les plus récents · année de sortie', 'Newest movies · release year') : tx('Derniers titres importés', 'Recently imported titles');
  // Showcase: the newest titles that have artwork.
  const heroSlides: HeroSlide[] = (overview?.recent ?? []).filter((item) => item.available !== 0 && (item.backdropUrl || item.posterUrl)).slice(0, 5).map((item) => ({
    key: item.id, eyebrow: kind === 'movie' ? tx('À L’AFFICHE DE VOS SOURCES', 'NOW IN YOUR SOURCES') : tx('NOUVELLES SÉRIES', 'NEW SERIES'), title: item.name,
    description: item.plot, imageUrl: item.backdropUrl ?? item.posterUrl, meta: [item.year ? String(item.year) : null, item.genre?.split(',').slice(0, 2).join(', '), item.rating ? `★ ${item.rating.toFixed(1)}` : null],
    primary: kind === 'movie' ? { label: tx('Regarder', 'Watch'), icon: 'play', onPress: () => router.push({ pathname: '/watch/movie/[id]', params: { id: item.id } }) } : { label: tx('Voir les épisodes', 'See episodes'), icon: 'albums-outline', onPress: () => router.push({ pathname: '/media/[kind]/[id]', params: { kind, id: item.id } }) },
    secondary: kind === 'movie' ? { label: tx('Plus d’infos', 'More info'), icon: 'information-circle-outline', onPress: () => router.push({ pathname: '/media/[kind]/[id]', params: { kind, id: item.id } }) } : undefined,
  }));
  const editorialGroups = preferences.getShowRawCategories() ? overview?.groups ?? [] : overview?.collections ?? [];
  const preferredCategoryIds = overview?.groups.filter((group) => group.preferred).flatMap((group) => group.categoryIds) ?? [];
  const header = <View style={styles.section}>
    {heroSlides.length > 0 && <HeroCarousel slides={heroSlides} />}
    {!!overview?.platforms?.length && <View style={styles.section}><Text style={styles.groupTitle}>{tx('Vos plateformes', 'Your platforms')}</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontal}>{overview.platforms.map((platform) => <PlatformTile count={platform.count} key={platform.id} name={platform.name} onPress={() => setBrowse({ title: platform.name, filter: { categoryIds: platform.categoryIds } })} />)}</ScrollView></View>}
    <Text style={styles.muted}>{tx('Explorez vos sources par catégorie. Les nouveautés dépendent des informations fournies.', 'Explore your sources by category. New releases depend on the supplied information.')}</Text>
    <Panel style={styles.explorer}>
      <Text style={styles.explorerTitle}>{tx('Explorer selon vos envies', 'Explore your way')}</Text>
      <Text style={styles.muted}>{tx('Les genres et les pays sont des filtres indépendants : aucun titre n’est enfermé dans un seul dossier.', 'Genres and countries are independent filters: no title is locked into a single folder.')}</Text>
      {!!overview?.themes?.length && <><Text style={styles.facetLabel}>{tx('GENRES ET UNIVERS', 'GENRES & INTERESTS')}</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.facetRow}>{overview.themes.map((facet) => <FilterChip active={false} key={facet.id} label={`${facet.name} · ${facet.count}`} onPress={() => setBrowse({ title: facet.name, filter: { categoryIds: facet.categoryIds } })} />)}</ScrollView></>}
      {!!overview?.countries?.length && <><Text style={styles.facetLabel}>{tx('PAYS ET RÉGIONS', 'COUNTRIES & REGIONS')}</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.facetRow}>{overview.countries.map((facet) => <FilterChip active={false} key={facet.id} label={`${facet.name} · ${facet.count}`} onPress={() => setBrowse({ title: facet.name, filter: { categoryIds: facet.categoryIds } })} />)}</ScrollView></>}
      <View style={styles.explorerActions}><ActionButton label={tx('Tous les titres', 'All titles')} icon="grid-outline" onPress={() => setBrowse({ title: tx('Tous les titres', 'All titles'), filter: {} })} />{favorites.length > 0 && <ActionButton label={tx('Mes favoris', 'My favorites')} icon="heart-outline" variant="secondary" onPress={() => setBrowse({ title: tx('Ma liste', 'My list'), filter: { favorites: true } })} />}</View>
    </Panel>
    {preferredCategoryIds.length > 0 && <ActionButton label={tx('Voir mes pays préférés', 'View my preferred countries')} icon="globe-outline" variant="secondary" onPress={() => setBrowse({ title: tx('Mes pays préférés', 'My preferred countries'), filter: { categoryIds: preferredCategoryIds } })} />}
    {continuing.length > 0 && <ContentRail title={tx('Continuer à regarder', 'Continue watching')} data={continuing} keyExtractor={(item) => `${item.mediaKind}:${item.mediaId}`} renderItem={({ item }) => <MediaPoster imageUrl={item.imageUrl} meta={item.subtitle ?? tx(`Reprendre à ${Math.floor(item.positionSeconds / 60)} min`, `Resume at ${Math.floor(item.positionSeconds / 60)} min`)} progress={item.durationSeconds > 0 ? item.positionSeconds / item.durationSeconds : 0} title={item.title} width={railWidth} onPress={() => router.push({ pathname: item.mediaKind === 'movie' ? '/watch/movie/[id]' : '/watch/episode/[id]', params: { id: item.mediaId } })} />} />}
    {!!overview?.recent.length && <><ContentRail title={recentTitle} data={overview.recent} keyExtractor={(item) => item.id} renderItem={({ item }) => <Poster item={item} kind={kind} width={railWidth} />} /><ActionButton label={tx('Voir tous les titres récents', 'See all recent titles')} variant="secondary" onPress={() => setBrowse({ title: recentTitle, filter: { recent: true } })} /></>}
    {favorites.length > 0 && <><ContentRail title={tx('Ma liste', 'My list')} data={favorites} keyExtractor={(item) => item.id} renderItem={({ item }) => <Poster item={item} kind={kind} width={railWidth} />} /><ActionButton label={tx('Voir tous les favoris', 'See all favorites')} variant="secondary" onPress={() => setBrowse({ title: tx('Ma liste', 'My list'), filter: { favorites: true } })} /></>}
  </View>;

  return <Screen navigation><View style={[styles.container, { paddingHorizontal: gutter }]}>
    <PageHeader eyebrow={tx('À REGARDER', 'DISCOVER')} title={kind === 'movie' ? tx('Films', 'Movies') : tx('Séries', 'Series')} subtitle={overview ? tx(`${overview.total} titres · ${editorialGroups.length} collections`, `${overview.total} titles · ${editorialGroups.length} collections`) : tx('Chargement du catalogue…', 'Loading catalog…')} />
    <View style={styles.sectionHeading}><TextInput accessibilityLabel={tx('Rechercher dans tout le catalogue', 'Search the entire catalog')} autoCorrect={false} placeholder={tx('Rechercher un titre…', 'Search for a title…')} placeholderTextColor={colors.textMuted} style={[styles.search,{flex:1,minWidth:180}]} value={query} onChangeText={setQuery} /><ActionButton label={tx('Filtres et classement', 'Filters and organization')} icon="options-outline" variant="secondary" onPress={()=>setTools(true)} /></View>
    {showGrid && <View style={styles.sectionHeading}><ActionButton label={tx('Découvrir', 'Discover')} variant="secondary" icon="arrow-back" onPress={() => { setBrowse(null); setQuery(''); }} /><Text style={styles.groupTitle}>{browse?.title ?? tx('Résultats de recherche', 'Search results')}</Text></View>}
    {error && <Text accessibilityRole="alert" style={styles.error}>{tx('Chargement impossible. Revenez sur cet onglet pour réessayer.', 'Unable to load. Return to this tab to try again.')}</Text>}
    {showGrid ? <CatalogGrid key={`${kind}:${revision}:${JSON.stringify(filter)}`} kind={kind} filter={filter} columns={columns} width={cardWidth} /> : !overview ? (!error && <LoadingSkeleton />) : overview.total === 0 ? <EmptyState title={tx('Aucun titre importé', 'No titles imported')} detail={tx('Ajoutez ou actualisez une source contenant des films et séries.', 'Add or refresh a source containing movies and series.')} /> : <FlatList data={editorialGroups} key={`${kind}:${revision}:${preferences.getShowRawCategories()}`} keyExtractor={(group) => group.id} ListHeaderComponent={header} contentContainerStyle={styles.editorial} initialNumToRender={2} maxToRenderPerBatch={2} windowSize={3} renderItem={({ item }) => <CategoryRail group={item} kind={kind} width={railWidth} onBrowse={selectBrowse} />} />}
    {tools && <CatalogTools kind={kind} filter={filter} onClose={()=>setTools(false)} onApply={next=>setBrowse({title:tx('Votre sélection','Your selection'),filter:next})} />}
  </View></Screen>;
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: spacing.md, paddingTop: spacing.lg },
  search: { color: colors.text, backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, minHeight: 48, paddingHorizontal: spacing.md, fontSize: 16 },
  editorial: { gap: spacing.xl, paddingBottom: 112 },
  section: { gap: spacing.md },
  sectionHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  groupTitle: { color: colors.text, fontSize: Platform.isTV ? 24 : 19, fontWeight: '800', flex: 1, minWidth: 100 },
  groupHeading: { flex: 1, minWidth: 120 },
  forYou: { color: colors.accent, fontSize: 10, fontWeight: '900', letterSpacing: 1.2, marginTop: spacing.xs },
  horizontal: { gap: spacing.sm },
  grid: { gap: spacing.md, paddingBottom: 112 },
  muted: { color: colors.textMuted, fontSize: 14 },
  error: { color: colors.danger, fontSize: 14 },
  explorer: { gap: spacing.md, overflow: 'hidden' },
  explorerTitle: { color: colors.text, fontSize: Platform.isTV ? 24 : 20, fontWeight: '900' },
  facetLabel: { color: colors.accent, fontSize: 11, fontWeight: '900', letterSpacing: 1.4, marginTop: spacing.sm },
  facetRow: { gap: spacing.sm, paddingRight: spacing.lg },
  explorerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
