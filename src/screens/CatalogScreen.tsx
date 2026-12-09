import { useFocusEffect, useRouter } from 'expo-router';
import { useScreenSize } from '../theme/screen';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Text } from '../components/NexusText';
import { MediaPoster, SeeAllCard } from '../components/MediaCards';
import { ActionButton, ContentRail, EmptyState, FilterChip, IconButton, LoadingSkeleton } from '../components/NexusUI';
import { MediaNotLoaded, usePendingMedia } from '../components/MediaPending';
import { Screen } from '../components/Screen';
import { cachedOverview, CatalogRepository, staleOverview, subscribeOverviewRebuilt, type CatalogCard, type CatalogFilter, type CatalogGroup, type CatalogKind, type CatalogOverview, type CatalogSort } from '../repositories/CatalogRepository';
import { localizedLanguageName } from '../services/channelPresentation';
import { WatchProgressRepository, type ContinueWatchingItem } from '../repositories/WatchProgressRepository';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
import { plausibleYear, runtimeLabel } from '../services/homeFeed';
import { vodEnrichment } from '../services/vodEnrichment';
import { foregroundWork } from '../services/foregroundWork';
import { localizedGenres } from '../services/genreLabels';
import { colors, layout, radii, spacing, typography } from '../theme/tokens';
import { useI18n } from '../i18n';
import { preferences } from '../storage/preferences';
import { CatalogTools } from '../components/CatalogTools';
import { HomeHero, type HomeFeature } from '../components/HomeHero';
import { RevealProvider, RevealRow, useFocusReveal } from '../hooks/useFocusReveal';
import { PlatformTile } from '../components/Showcase';
import { latestOnly } from '../utils/latestOnly';
import { useCatalogOrganizing } from '../services/catalogOrganizing';
import { useImportActivity } from '../services/importActivity';

const repository = new CatalogRepository();
const progressRepository = new WatchProgressRepository();
const PAGE_SIZE = 48;
const textScale = Platform.isTV ? typography.tv : typography.mobile;
type Browse = { title: string; filter: CatalogFilter };

/** A card with the details read for its movie since the rows were built (plot, genre, length). */
function withDetails(item: CatalogCard) {
  const info = vodEnrichment.known(item.id);
  if (!info) return { item, runtime: null };
  return { item: { ...item, plot: item.plot ?? info.plot, rating: item.rating ?? info.rating, year: item.year ?? info.year, genre: item.genre ?? (info.genre || null) }, runtime: runtimeLabel(info.durationSeconds) };
}
/** The titles a row shows from the focused one on: their details are read first. */
const around = (row: readonly CatalogCard[], item: CatalogCard) => { const at = Math.max(0, row.findIndex((card) => card.id === item.id)); return row.slice(at, at + 5).map((card) => card.id); };

/** Titles the provider added in the last `days` days, latest first. */
const addedFilter = (days: number): CatalogFilter => ({ addedSince: new Date(Date.now() - days * 86_400_000).toISOString(), sort: 'added' });

const cardMeta = (item: CatalogCard) => [plausibleYear(item.year), item.rating ? `★ ${item.rating.toFixed(1)}` : null].filter(Boolean).join(' · ');

function Poster({ item, width, kind, onFocus }: { item: CatalogCard; width: number; kind: CatalogKind; onFocus?: (item: CatalogCard) => void }) {
  const router = useRouter();
  const { tx, language } = useI18n();
  const meta = cardMeta(item) || (kind === 'series' ? tx('Série', 'Series') : tx('Film', 'Movie'));
  // In the TV rows the featured title above names the focused card, and the row names the genre:
  // the artwork alone is enough there, which keeps a whole row on screen under the featured title.
  const bare = Platform.isTV && onFocus !== undefined;
  return <MediaPoster badge={item.available === 0 ? tx('Indisponible', 'Unavailable') : bare ? null : localizedGenres(item.genre, language, 1)[0]} caption={!bare} focusKey={`${kind}:${item.id}`} imageUrl={item.posterUrl} meta={meta} onFocus={onFocus ? () => onFocus(item) : undefined}
    onPress={() => { if (item.available !== 0) router.push({ pathname: '/media/[kind]/[id]', params: { kind, id: item.id } }); }} title={item.name} width={width} />;
}

const CategoryRail = memo(function CategoryRail({ group, kind, width, onBrowse, onFocusCard }: { group: CatalogGroup; kind: CatalogKind; width: number; onBrowse: (browse: Browse) => void; onFocusCard: (item: CatalogCard, row: readonly CatalogCard[]) => void }) {
  const { tx } = useI18n();
  const browse = () => onBrowse({ title: group.name, filter: { categoryIds: group.categoryIds } });
  return <ContentRail data={group.preview} keyExtractor={(item) => item.id} title={group.name}
    subtitle={group.preferred ? tx(`Pour vous · ${group.count} titres`, `For you · ${group.count} titles`) : tx(`${group.count} titres`, `${group.count} titles`)}
    footer={group.count > group.preview.length ? <SeeAllCard detail={group.name} label={tx(`Voir les ${group.count} titres`, `See all ${group.count} titles`)} onPress={browse} width={width} /> : null}
    renderItem={({ item }) => <Poster item={item} kind={kind} onFocus={(card) => onFocusCard(card, group.preview)} width={width} />} />;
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
  return <FlatList removeClippedSubviews={!Platform.isTV} key={columns} data={items} numColumns={columns} keyExtractor={(item) => item.id} renderItem={({ item }) => <Poster item={item} kind={kind} width={width} />} columnWrapperStyle={styles.horizontal} contentContainerStyle={styles.grid} initialNumToRender={12} maxToRenderPerBatch={8} windowSize={5}
    ListHeaderComponent={<Text style={styles.muted}>{tx(`${total} titres · ${items.length} affichés`, `${total} titles · ${items.length} shown`)}</Text>}
    ListEmptyComponent={!loading && !error ? <EmptyState title={tx('Aucun résultat', 'No results')} detail={tx('Essayez un autre titre ou une autre catégorie.', 'Try another title or category.')} /> : null}
    onEndReached={() => { if (!error && items.length < total) void fetchPage(items.length); }} onEndReachedThreshold={0.5}
    ListFooterComponent={error ? <ActionButton label={tx('Réessayer', 'Try again')} onPress={() => void fetchPage(items.length)} /> : loading ? <ActivityIndicator color={colors.accentStrong} /> : null} />;
}

/** `kindSwitch`: the Films / Séries switch of the phone tab, shown in place of the title. */
export function CatalogScreen({ kind, kindSwitch }: { kind: CatalogKind; kindSwitch?: ReactNode }) {
  const { language, tx } = useI18n();
  const router = useRouter();
  // An empty catalog while an import or its classification runs is one still arriving, not one without titles.
  const importing = useImportActivity() !== null, organizing = useCatalogOrganizing();
  const arriving = importing || organizing;
  // Films and series the viewer has not loaded yet: the empty screen offers them.
  const pending = usePendingMedia();
  const { width, compact, windowClass, gutter } = useScreenSize();
  const columns = Platform.isTV ? 5 : windowClass === 'expanded' ? 4 : windowClass === 'medium' ? 3 : 2;
  const cardWidth = Math.max(80, Math.floor((width - (Platform.isTV ? layout.tvSidebarCollapsed : 0) - gutter * 2 - spacing.sm * (columns - 1)) / columns));
  const railWidth = Platform.isTV ? 124 : compact ? 132 : 168;
  const [overview, setOverview] = useState<CatalogOverview | null>(() => staleOverview(kind));
  const [revision, setRevision] = useState('');
  const [favorites, setFavorites] = useState<CatalogCard[]>([]);
  const [continuing, setContinuing] = useState<ContinueWatchingItem[]>([]);
  const [query, setQuery] = useState('');
  const [browse, setBrowse] = useState<Browse | null>(null);
  // The order chosen on the grid, for the selection it was chosen on: a new one starts from its own order.
  const [sorted, setSorted] = useState<{ browse: Browse | null; sort: CatalogSort } | null>(null);
  const sort = sorted && sorted.browse === browse ? sorted.sort : null;
  const [tools, setTools] = useState(false);
  const [error, setError] = useState(false);
  const [focused, setFocused] = useState<HomeFeature | null>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The card the featured title shows, so details read for it a moment later show at once.
  const featured = useRef<CatalogCard | null>(null);
  const list = useRef<FlatList<CatalogGroup>>(null);
  const { anchor, reveal } = useFocusReveal(list);
  useEffect(() => () => { if (focusTimer.current) clearTimeout(focusTimer.current); }, []);
  useFocusEffect(useCallback(() => {
    let active = true;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      const current = () => active && request === generation;
      try {
        const presentation = { categoryLabelOverrides: preferences.getCategoryLabelOverrides(), preferredCountries: preferences.getPreferredCountries(), preferredThemes: preferences.getPreferredThemes(), showRawCategories: preferences.getShowRawCategories() };
        // The rows do not wait for the favorites and the titles in progress (7.5 s for the favorites once,
        // behind the background work of a start): each row comes when it is read, ahead of that work.
        void foregroundWork(() => repository.page(kind, { favorites: true }, 0, 18)).then((saved) => { if (current()) setFavorites(saved.items); }).catch(() => undefined);
        void foregroundWork(() => progressRepository.continueWatching(40))
          .then((progress) => { if (current()) setContinuing(progress.filter((entry) => entry.mediaKind === (kind === 'movie' ? 'movie' : 'episode'))); }).catch(() => undefined);
        const version = `${await repository.revision()}:${language}:${JSON.stringify(presentation)}`;
        const catalog = await cachedOverview(repository, kind, version, presentation);
        if (!current()) return;
        setOverview(catalog); setRevision(version);
        // What the screen shows on arrival is read first: the featured title, the newest, the first rows.
        if (kind === 'movie') vodEnrichment.want([...catalog.recent.slice(0, 8), ...(preferences.getShowRawCategories() ? catalog.groups : catalog.collections).slice(0, 2).flatMap((group) => group.preview.slice(0, 6))]
          .filter((card) => card.available !== 0 && !card.plot).map((card) => card.id));
        setError(false);
      } catch { if (active && request === generation) setError(true); }
    };
    void refresh();
    const unsubscribe = subscribeCatalogInvalidation(() => { void refresh(); });
    // Rows shown from an older snapshot are replaced in place once rebuilt (same revision: no remount).
    const unsubscribeRebuilt = subscribeOverviewRebuilt(() => { void refresh(); });
    return () => { active = false; unsubscribe(); unsubscribeRebuilt(); };
  }, [kind, language]));

  const filter = useMemo(() => ({ ...browse?.filter, query: query.trim(), ...(sort ? { sort } : {}) }), [browse, query, sort]);
  const order = sort ?? browse?.filter.sort ?? (browse?.filter.recent ? 'recent' : 'title');
  const selectBrowse = useCallback((next: Browse) => setBrowse(next), []);
  // A phone opens search from the magnifier: straight to the results page, its field already focused.
  const [searching, setSearching] = useState(false);
  const showGrid = Boolean(browse || query.trim() || searching);
  const openMedia = useCallback((id: string) => router.push({ pathname: '/media/[kind]/[id]', params: { kind, id } }), [kind, router]);
  const eyebrow = kind === 'movie' ? tx('Film', 'Movie') : tx('Série', 'Series');
  const cardFeature = useCallback((card: CatalogCard, label: string): HomeFeature => { const { item, runtime } = withDetails(card); return {
    key: `${kind}:${item.id}`, eyebrow: label, title: item.name, note: item.plot, imageUrl: item.posterUrl ?? item.backdropUrl,
    meta: [plausibleYear(item.year), runtime, localizedGenres(item.genre, language, 2).join(', '), item.rating ? `★ ${item.rating.toFixed(1)}` : null].filter((part): part is string | number => Boolean(part)).map(String),
    primary: kind === 'movie' ? { label: tx('Regarder', 'Watch'), icon: 'play', onPress: () => router.push({ pathname: '/watch/movie/[id]', params: { id: item.id } }) } : { label: tx('Voir les épisodes', 'See episodes'), icon: 'albums-outline', onPress: () => openMedia(item.id) },
    secondary: kind === 'movie' ? { label: tx('Plus d’infos', 'More info'), icon: 'information-circle-outline', onPress: () => openMedia(item.id) } : undefined,
  }; }, [kind, language, openMedia, router, tx]);
  // The featured title follows the focus after a short pause, so moving fast along a row does not load every artwork.
  const follow = useCallback((item: CatalogCard, row?: readonly CatalogCard[]) => {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => {
      featured.current = item;
      setFocused(cardFeature(item, eyebrow));
      if (kind === 'movie' && item.available !== 0) vodEnrichment.want(row ? around(row, item) : [item.id]);
    }, 140);
  }, [cardFeature, eyebrow, kind]);
  // Details read for the featured movie show without moving the focus or rebuilding the rows.
  useEffect(() => kind !== 'movie' ? undefined : vodEnrichment.subscribe((saved) => {
    const card = featured.current;
    if (card && saved.some((entry) => entry.movieId === card.id)) setFocused(cardFeature(card, eyebrow));
  }), [cardFeature, eyebrow, kind]);
  const resumeFeature = (item: ContinueWatchingItem): HomeFeature => ({
    key: `resume:${item.mediaKind}:${item.mediaId}`, eyebrow: item.newEpisode ? tx('Nouvel épisode', 'New episode') : item.upNext ? tx('Épisode suivant', 'Next episode') : tx('Reprendre', 'Resume'), title: item.title,
    meta: item.subtitle ? [item.subtitle] : [], imageUrl: item.imageUrl, progress: !item.upNext && item.durationSeconds > 0 ? item.positionSeconds / item.durationSeconds : undefined,
    primary: { label: item.upNext ? tx('Regarder', 'Watch') : tx('Reprendre', 'Resume'), icon: 'play', onPress: () => resume(item) },
  });
  const resume = (item: ContinueWatchingItem) => router.push({ pathname: item.mediaKind === 'movie' ? '/watch/movie/[id]' : '/watch/episode/[id]', params: { id: item.mediaId } });

  const firstWithArt = overview?.recent.find((item) => item.available !== 0 && (item.posterUrl || item.backdropUrl));
  const initial = firstWithArt ? cardFeature(firstWithArt, kind === 'movie' ? tx('À l’affiche', 'Now showing') : tx('Nouvelle série', 'New series')) : null;
  const hero = focused ?? initial;
  // On TV the featured title stays at the top while the rows scroll under it, as on the home screen.
  const pinned = Platform.isTV && !showGrid && hero !== null;
  const editorialGroups = preferences.getShowRawCategories() ? overview?.groups ?? [] : overview?.collections ?? [];
  const preferredCategoryIds = overview?.groups.filter((group) => group.preferred).flatMap((group) => group.categoryIds) ?? [];
  const recentTitle = kind === 'movie' ? tx('À l’affiche', 'Now showing') : tx('Nouveautés', 'New arrivals');
  const addedDays = overview?.added?.days ?? 7;
  const addedTitle = kind === 'movie' ? (addedDays <= 7 ? tx('Ajoutés cette semaine', 'Added this week') : tx('Ajoutés ce mois-ci', 'Added this month'))
    : (addedDays <= 7 ? tx('Mises à jour cette semaine', 'Updated this week') : tx('Mises à jour ce mois-ci', 'Updated this month'));
  const spoken = overview?.inLanguage ? localizedLanguageName(overview.inLanguage.language, language) : '';
  const languageTitle = tx(`En ${spoken.toLowerCase()}`, `In ${spoken}`);
  const ratedTitle = tx('Les mieux notés', 'Top rated');
  const highlight = (title: string, items: CatalogCard[] | undefined, filter: () => CatalogFilter, subtitle?: string) => !!items?.length && <ContentRail title={title} subtitle={subtitle} data={items} keyExtractor={(item) => item.id}
    footer={<SeeAllCard label={tx('Tout voir', 'See all')} onPress={() => setBrowse({ title, filter: filter() })} width={railWidth} />}
    renderItem={({ item }) => <Poster item={item} kind={kind} onFocus={(card) => follow(card, items)} width={railWidth} />} />;
  const allTitles = () => setBrowse({ title: tx('Tous les titres', 'All titles'), filter: {} });
  const facetRow = (label: string, facets: CatalogOverview['themes']) => !!facets?.length && <RevealRow style={styles.facets}>
    <Text style={styles.facetLabel}>{label}</Text>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.facetRow}>{facets.map((facet) => <FilterChip active={false} key={facet.id} label={`${facet.name} · ${facet.count}`} onPress={() => setBrowse({ title: facet.name, filter: { categoryIds: facet.categoryIds } })} />)}</ScrollView>
  </RevealRow>;

  const searchField = <TextInput accessibilityLabel={tx('Rechercher dans tout le catalogue', 'Search the entire catalog')} autoCorrect={false} placeholder={tx('Rechercher un titre…', 'Search for a title…')} placeholderTextColor={colors.textMuted} style={[styles.search, compact && styles.searchCompact]} value={query} onChangeText={setQuery} />;
  // A phone: the switch (or the title) with two round buttons, then the search on its own line.
  const toolbar = compact ? <View style={styles.compactBar}>
    <View style={styles.compactRow}>
      {kindSwitch ?? <Text accessibilityRole="header" style={[styles.pageTitle, styles.compactTitle]}>{kind === 'movie' ? tx('Films', 'Movies') : tx('Séries', 'Series')}</Text>}
      <View style={styles.spacer} />
      <IconButton icon="search-outline" label={tx('Rechercher un titre', 'Search for a title')} onPress={() => setSearching(true)} />
      <IconButton icon="options-outline" label={tx('Filtres', 'Filters')} onPress={() => setTools(true)} />
    </View>
  </View> : <View style={styles.toolbar}>
    <View style={styles.titleBlock}>
      {kindSwitch ?? <Text accessibilityRole="header" style={styles.pageTitle}>{kind === 'movie' ? tx('Films', 'Movies') : tx('Séries', 'Series')}</Text>}
      <Text style={styles.muted}>{overview ? tx(`${overview.total} titres`, `${overview.total} titles`) : tx('Chargement du catalogue…', 'Loading catalog…')}</Text>
    </View>
    {searchField}
    <ActionButton icon="grid-outline" label={tx('Tous les titres', 'All titles')} onPress={allTitles} variant="secondary" />
    <ActionButton icon="options-outline" label={tx('Filtres', 'Filters')} onPress={() => setTools(true)} variant="secondary" />
  </View>;

  const header = <View style={styles.section}>
    <View ref={anchor} />
    {!pinned && toolbar}
    {hero && !pinned && <HomeHero autoFocus bleed={compact ? 0 : gutter} feature={hero} />}
    {pinned && toolbar}
    {error && <Text accessibilityRole="alert" style={styles.error}>{tx('Chargement impossible. Revenez sur cet onglet pour réessayer.', 'Unable to load. Return to this tab to try again.')}</Text>}
    {continuing.length > 0 && <ContentRail title={tx('Reprendre', 'Continue watching')} data={continuing} keyExtractor={(item) => `${item.mediaKind}:${item.mediaId}`}
      renderItem={({ item }) => <MediaPoster caption={!Platform.isTV} focusKey={`resume:${item.mediaId}`} imageUrl={item.imageUrl} badge={item.newEpisode ? tx('Nouvel épisode', 'New episode') : null} meta={item.subtitle ?? tx(`Reprendre à ${Math.floor(item.positionSeconds / 60)} min`, `Resume at ${Math.floor(item.positionSeconds / 60)} min`)}
        onFocus={() => { if (focusTimer.current) clearTimeout(focusTimer.current); focusTimer.current = setTimeout(() => { featured.current = null; setFocused(resumeFeature(item)); }, 140); }}
        onPress={() => resume(item)} progress={item.durationSeconds > 0 ? item.positionSeconds / item.durationSeconds : 0} title={item.title} width={railWidth} />} />}
    {/* What the provider added this week (this month when the week is thin) comes first: the reason to open the tab. */}
    {highlight(addedTitle, overview?.added?.items, () => addedFilter(addedDays))}
    {!!overview?.recent.length && <ContentRail title={recentTitle} data={overview.recent} keyExtractor={(item) => item.id}
      footer={<SeeAllCard label={tx('Toutes les nouveautés', 'All new titles')} onPress={() => setBrowse({ title: recentTitle, filter: { recent: true } })} width={railWidth} />}
      renderItem={({ item }) => <Poster item={item} kind={kind} onFocus={(card) => follow(card, overview.recent)} width={railWidth} />} />}
    {favorites.length > 0 && <ContentRail title={tx('Ma liste', 'My list')} data={favorites} keyExtractor={(item) => item.id}
      footer={favorites.length >= 18 ? <SeeAllCard label={tx('Toute ma liste', 'All my list')} onPress={() => setBrowse({ title: tx('Ma liste', 'My list'), filter: { favorites: true } })} width={railWidth} /> : null}
      renderItem={({ item }) => <Poster item={item} kind={kind} onFocus={(card) => follow(card, favorites)} width={railWidth} />} />}
    {overview?.inLanguage && highlight(languageTitle, overview.inLanguage.items, () => ({ language: overview.inLanguage!.language, sort: 'recent' }))}
    {highlight(ratedTitle, overview?.topRated, () => ({ minRating: 7.5, minYear: new Date().getFullYear() - 10, sort: 'rating' }), tx('Notes de votre fournisseur, dix dernières années', 'Your provider’s ratings, last ten years'))}
    {!!overview?.platforms?.length && <RevealRow style={styles.section}><Text style={styles.railTitle}>{tx('Vos plateformes', 'Your platforms')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontal}>{overview.platforms.map((platform) => <PlatformTile count={platform.count} key={platform.id} name={platform.name} onPress={() => setBrowse({ title: platform.name, filter: { categoryIds: platform.categoryIds } })} />)}</ScrollView></RevealRow>}
    {facetRow(tx('Genres et univers', 'Genres and interests'), overview?.themes)}
    {compact && <RevealRow style={styles.row}><ActionButton icon="grid-outline" label={tx('Tous les titres', 'All titles')} onPress={allTitles} variant="secondary" /></RevealRow>}
  </View>;

  const footer = <View style={styles.section}>
    {facetRow(tx('Pays et régions', 'Countries and regions'), overview?.countries)}
    {preferredCategoryIds.length > 0 && <RevealRow style={styles.row}><ActionButton icon="globe-outline" label={tx('Voir mes pays préférés', 'View my preferred countries')} onPress={() => setBrowse({ title: tx('Mes pays préférés', 'My preferred countries'), filter: { categoryIds: preferredCategoryIds } })} variant="secondary" /></RevealRow>}
  </View>;

  return <Screen navigation>
    {showGrid ? <View style={[styles.container, { paddingHorizontal: gutter }]}>
      {compact ? <View style={styles.compactBar}>
        <View style={styles.compactRow}>
          <IconButton icon="arrow-back" label={kind === 'movie' ? tx('Films', 'Movies') : tx('Séries', 'Series')} onPress={() => { setBrowse(null); setQuery(''); setSearching(false); }} />
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.pageTitle, styles.compactTitle, styles.spacer]}>{browse?.title ?? tx('Résultats de recherche', 'Search results')}</Text>
          <IconButton icon="options-outline" label={tx('Filtres', 'Filters')} onPress={() => setTools(true)} />
        </View>
        {searching && !browse ? <TextInput accessibilityLabel={tx('Rechercher dans tout le catalogue', 'Search the entire catalog')} autoCorrect={false} autoFocus placeholder={tx('Rechercher un titre…', 'Search for a title…')} placeholderTextColor={colors.textMuted} returnKeyType="search" style={[styles.search, styles.searchCompact]} value={query} onChangeText={setQuery} /> : searchField}
        {order !== 'rating' && <View style={styles.compactRow}>{([['recent', tx('Récents', 'Latest')], ['title', tx('A à Z', 'A to Z')]] as const).map(([value, label]) =>
          <FilterChip active={order === value || (value === 'recent' && order === 'added')} key={value} label={label} onPress={() => setSorted({ browse, sort: value })} />)}</View>}
      </View> : <View style={styles.toolbar}>
        <ActionButton autoFocus={Platform.isTV} icon="arrow-back" label={kind === 'movie' ? tx('Films', 'Movies') : tx('Séries', 'Series')} onPress={() => { setBrowse(null); setQuery(''); }} variant="secondary" />
        <Text numberOfLines={1} style={[styles.pageTitle, styles.gridTitle]}>{browse?.title ?? tx('Résultats de recherche', 'Search results')}</Text>
        {/* A ranking (best rated) keeps its order; any other selection can be read latest first or A to Z. */}
        {order !== 'rating' && ([['recent', tx('Récents', 'Latest')], ['title', tx('A à Z', 'A to Z')]] as const).map(([value, label]) =>
          <FilterChip active={order === value || (value === 'recent' && order === 'added')} key={value} label={label} onPress={() => setSorted({ browse, sort: value })} />)}
        <TextInput accessibilityLabel={tx('Rechercher dans tout le catalogue', 'Search the entire catalog')} autoCorrect={false} placeholder={tx('Rechercher un titre…', 'Search for a title…')} placeholderTextColor={colors.textMuted} style={styles.search} value={query} onChangeText={setQuery} />
        <ActionButton icon="options-outline" label={tx('Filtres', 'Filters')} onPress={() => setTools(true)} variant="secondary" />
      </View>}
      <CatalogGrid key={`${kind}:${revision}:${JSON.stringify(filter)}`} kind={kind} filter={filter} columns={columns} width={cardWidth} />
    </View>
    : <>
      {pinned && <HomeHero autoFocus feature={hero} inset={gutter} />}
      {!overview ? <View style={[styles.container, { paddingHorizontal: gutter }]}>{toolbar}{error ? <Text accessibilityRole="alert" style={styles.error}>{tx('Chargement impossible. Revenez sur cet onglet pour réessayer.', 'Unable to load. Return to this tab to try again.')}</Text> : <LoadingSkeleton />}</View>
        : overview.total === 0 ? <View style={[styles.container, { paddingHorizontal: gutter }]}>{toolbar}{arriving ? <EmptyState icon="hourglass-outline" title={tx('Films et séries en cours de chargement', 'Movies and series on their way')} detail={tx('Ils apparaissent ici dès qu’ils sont classés. Les chaînes sont déjà regardables.', 'They appear here as soon as they are sorted. Channels can already be watched.')} action={<ActionButton autoFocus icon="tv-outline" label={tx('Regarder la TV en direct', 'Watch live TV')} onPress={() => router.navigate('/(tabs)/live')} />} />
          : pending[0] ? <MediaNotLoaded source={pending[0]} />
          : <EmptyState title={tx('Aucun titre importé', 'No titles imported')} detail={tx('Ajoutez ou actualisez une source contenant des films et séries.', 'Add or refresh a source containing movies and series.')} />}</View>
        : <RevealProvider value={reveal}><FlatList removeClippedSubviews={!Platform.isTV} data={editorialGroups} ref={list} key={`${kind}:${revision}:${preferences.getShowRawCategories()}`} keyExtractor={(group) => group.id} ListHeaderComponent={header} ListFooterComponent={footer}
          contentContainerStyle={[styles.editorial, { paddingHorizontal: gutter }, pinned && styles.pinnedRows]} initialNumToRender={3} maxToRenderPerBatch={2} windowSize={5}
          renderItem={({ item }) => <CategoryRail group={item} kind={kind} onBrowse={selectBrowse} onFocusCard={follow} width={railWidth} />} /></RevealProvider>}
    </>}
    {tools && <CatalogTools kind={kind} filter={filter} onClose={() => setTools(false)} onApply={(next) => setBrowse({ title: tx('Votre sélection', 'Your selection'), filter: next })} />}
  </Screen>;
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: spacing.md, paddingTop: spacing.lg },
  toolbar: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  titleBlock: { marginRight: spacing.md },
  pageTitle: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '700' },
  compactBar: { gap: spacing.sm },
  searchCompact: { flex: 0, minWidth: 0 },
  compactRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm },
  compactTitle: { flexShrink: 1, fontSize: textScale.sectionTitle + 4 },
  spacer: { flex: 1 },
  gridTitle: { flexShrink: 1, fontSize: textScale.sectionTitle, marginHorizontal: spacing.sm },
  search: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, color: colors.text, flex: 1, fontSize: textScale.body, minHeight: Platform.isTV ? layout.tvTargetHeight : 48, minWidth: 180, paddingHorizontal: spacing.md },
  editorial: { gap: spacing.lg, paddingBottom: 112, paddingTop: spacing.lg },
  pinnedRows: { paddingTop: spacing.sm },
  section: { gap: spacing.lg },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  railTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  horizontal: { gap: spacing.sm },
  grid: { gap: spacing.md, paddingBottom: 112 },
  muted: { color: colors.textMuted, fontSize: textScale.meta },
  error: { color: colors.danger, fontSize: textScale.body },
  facets: { gap: spacing.sm },
  facetLabel: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  facetRow: { gap: spacing.sm, paddingRight: spacing.lg },
});
