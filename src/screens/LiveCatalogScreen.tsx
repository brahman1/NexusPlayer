import { type Href, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { breakpoints, screenSizeOf } from '../theme/screen';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { perfMark } from '../services/perfMarkers';
import { ActivityIndicator, FlatList, Keyboard, Platform, ScrollView, StyleSheet, TextInput, useWindowDimensions, View, type ViewToken } from 'react-native';

import { LiveFamilySheet, LiveFilterSheet, LiveModal, LiveStationSheet, type LiveFacetSection } from '../components/LiveCatalogUI';
import { LiveModeSwitch, LiveQuickFilters, ProgrammeCard, type LiveMode } from '../components/LiveBrowse';
import { FocusableCard } from '../components/FocusableCard';
import { LiveChannelEditor } from '../components/LiveChannelEditor';
import { LiveNowCard, LiveNowRow } from '../components/LiveNowCard';
import { ActionButton, EmptyState, FilterChip } from '../components/NexusUI';
import { showToast } from '../components/Toast';
import { Text } from '../components/NexusText';
import { Screen } from '../components/Screen';
import { useStationGuide } from '../hooks/useStationGuide';
import { useViewingConnection } from '../hooks/useViewingConnection';
import { useI18n, localeOf } from '../i18n';
import { LiveCatalogRepository, staleLiveCatalog, type LiveCatalog } from '../repositories/LiveCatalogRepository';
import { guideBetween, type GuideSlot } from '../repositories/LiveProgrammeRepository';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
import { localizedCountryName, localizedLanguageName } from '../services/channelPresentation';
import { contentThemeLabel, type ContentThemeId } from '../services/contentTaxonomy';
import { bestLiveVariant, filterLiveCatalog, liveFacets, type LiveFilters, type LiveStation, type LiveVariant } from '../services/liveCatalog';
import { tonightProgrammes, tonightWindow } from '../services/liveSchedule';
import { rankLiveStations } from '../services/personalization';
import { defaultFamilyMember, familyVersionLabels, groupLiveFamilies, type LiveFamily } from '../services/liveFamilies';
import { deadEventStations, sportEventStationsInSlices, type SportEventStation } from '../services/sportEvents';
import { getDatabase } from '../storage/database';
import { experience } from '../storage/experience';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';
import { preferences } from '../storage/preferences';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { AppBar, FilterBar, Segmented, type FilterChipItem } from '../components/ui';

const repository = new LiveCatalogRepository();
const EMPTY_STATIONS: LiveStation[] = [];
const textScale = Platform.isTV ? typography.tv : typography.mobile;
const VIEWABILITY = { itemVisiblePercentThreshold: 10, minimumViewTime: 150 };
const TONIGHT_STATIONS = 150;

/**
 * Live TV: what is on now on every channel (favorites and the user's choices first), tonight's
 * programmes, and a switch to the full guide. A card plays its channel at once; holding it opens
 * its versions, favorite and settings.
 */
export function LiveCatalogScreen({ playlistId }: { playlistId?: string }) {
  const { language, tx } = useI18n();
  const router = useRouter();
  const params = useLocalSearchParams<{ theme?: string; mode?: string; filter?: string }>();
  const { width: windowWidth } = useWindowDimensions();
  const [width, setWidth] = useState(windowWidth);
  const [catalog, setCatalog] = useState<LiveCatalog | null>(staleLiveCatalog);
  // True until the first load ends: no empty-catalog frame before the focus effect starts loading.
  const [refreshing, setRefreshing] = useState(true);
  const [generation, setGeneration] = useState(0);
  const [error, setError] = useState(false);
  const [loadingStage, setLoadingStage] = useState('start');
  const [mode, setMode] = useState<LiveMode>(params.mode === 'tonight' ? 'tonight' : 'now');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [searchFocused, setSearchFocused] = useState(false);
  const [filters, setFilters] = useState<LiveFilters>({});
  const [filterSheet, setFilterSheet] = useState<LiveFacetSection | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [familyOf, setFamilyOf] = useState<{ family: LiveFamily; chosen: LiveStation } | null>(null);
  // The provider's event channels, read once per catalog between frames: those empty or over are hidden.
  const [events, setEvents] = useState<{ stations: LiveStation[]; found: SportEventStation[] } | null>(null);
  const [editing, setEditing] = useState<LiveStation | null>(null);
  const [showInventory, setShowInventory] = useState(false);
  const [preferredLanguages, setPreferredLanguages] = useState<string[]>(preferences.getPreferredLanguages);
  const [choices, setChoices] = useState(experience.get);
  const [history, setHistory] = useState(experience.history);
  const [less, setLess] = useState(experience.less);
  const [tonight, setTonight] = useState<{ key: string; schedule: ReadonlyMap<string, GuideSlot[]> } | null>(null);
  const connection = useViewingConnection(choices.dataMode);
  const { guide, clock, want } = useStationGuide();
  // The list's own width, not the window's: the page's margin for that width.
  const padding = screenSizeOf(width, 0).gutter;
  const gap = Platform.isTV ? spacing.md : 12;
  // A phone held upright lists its channels in rows: twice as many on screen as two columns of cards.
  const rows = !Platform.isTV && width < breakpoints.medium;
  // A phone searching shows the field and the channels found, nothing else (the switch and chips come back after).
  const searchMode = rows && (searchFocused || query.length > 0);
  const columns = rows ? 1 : Math.max(1, Math.min(6, Math.floor((width - 2 * padding + gap) / (Platform.isTV ? 236 : 168))));
  const cardWidth = Math.max(100, Math.floor((width - 2 * padding - gap * (columns - 1)) / columns));

  useEffect(() => subscribeCatalogInvalidation(() => setGeneration((value) => value + 1)), []);
  // Links from elsewhere (a theme, "tonight") open the screen on that view.
  // The theme and mode a first opening came with are read by their own states; the language sheet opens here.
  const [linked, setLinked] = useState<{ theme?: string; mode?: string; filter?: string }>({ theme: params.theme, mode: params.mode });
  if (linked.theme !== params.theme || linked.mode !== params.mode || linked.filter !== params.filter) {
    setLinked({ theme: params.theme, mode: params.mode, filter: params.filter });
    // « Chaînes par langue » (from « C'est prêt »): the languages and how many channels each has.
    if (params.filter === 'languages') setFilterSheet('languages');
    if (params.theme && ['sports', 'news', 'kids', 'cinema', 'documentary'].includes(params.theme)) setFilters({ theme: params.theme as ContentThemeId });
    if (params.mode === 'tonight' || params.mode === 'now') setMode(params.mode);
  }
  // From opening the screen to its first channels drawn.
  const opened = useRef<number | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    opened.current = Date.now();
    setPreferredLanguages(preferences.getPreferredLanguages());
    setChoices(experience.get()); setHistory(experience.history()); setLess(experience.less());
    setRefreshing(true);
    // After a synchronization the channels are read again: meanwhile, the last saved catalog.
    void repository.stale().then((value) => { if (active && value) setCatalog((current) => current ?? value); });
    void repository.load(generation, (stage) => { if (active) setLoadingStage(stage); }).then((value) => { if (active) setLoadingStage('activity'); return repository.activity(value); }).then((value) => {
      if (active) { setCatalog(value); setError(false); }
    }).catch(() => { if (active) setError(true); }).finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [generation]));

  const stations = useMemo(() => playlistId ? filterLiveCatalog(catalog?.stations ?? EMPTY_STATIONS, { playlistId }) : catalog?.stations ?? EMPTY_STATIONS, [catalog, playlistId]);
  const ranked = useMemo(() => rankLiveStations(stations, choices, history, less).map((item) => item.station), [stations, choices, history, less]);
  const facets = useMemo(() => liveFacets(stations), [stations]);
  const sourceNames = useMemo(() => new Map(catalog?.sources.map((source) => [source.id, source.name]) ?? []), [catalog]);
  const activeFilters = useMemo(() => ({ ...filters, playlistId: playlistId ?? filters.playlistId, query: deferredQuery }), [filters, playlistId, deferredQuery]);
  useEffect(() => {
    if (events?.stations === stations || !stations.length) return;
    let active = true;
    void sportEventStationsInSlices(stations, Date.now(), () => active).then((found) => { if (found) setEvents({ stations, found }); }).catch(() => undefined);
    return () => { active = false; };
  }, [stations, events]);
  // An event slot empty or over is hidden; it comes back as soon as its name announces a match.
  const dead = useMemo(() => events ? deadEventStations(events.found, clock) : null, [events, clock]);
  const results = useMemo(() => {
    const found = filterLiveCatalog(ranked, activeFilters);
    return dead?.size ? found.filter((station) => !dead.has(station.id)) : found;
  }, [ranked, activeFilters, dead]);
  // One row per channel, its versions in other languages behind it (AR · FR · EN): the one played first is
  // the last watched, else the viewer's language, else the best quality.
  const viewerLanguages = useMemo(() => [...new Set([...preferredLanguages, language])], [preferredLanguages, language]);
  const families = useMemo(() => {
    const byStation = new Map<string, { family: LiveFamily; labels: string[] }>();
    const shown = groupLiveFamilies(results).map((family) => {
      const chosen = defaultFamilyMember(family, viewerLanguages);
      if (family.members.length > 1) byStation.set(chosen.id, { family, labels: familyVersionLabels(family, chosen, viewerLanguages) });
      return chosen;
    });
    return { shown, byStation };
  }, [results, viewerLanguages]);
  const longPress = (station: LiveStation) => {
    const family = families.byStation.get(station.id)?.family;
    if (family) setFamilyOf({ family, chosen: station }); else setSelectedId(station.id);
  };
  // Until a first favorite, the list says how to add one: a long press is found by no one.
  const noFavorite = useMemo(() => stations.length > 0 && !stations.some((station) => station.isFavorite), [stations]);
  useEffect(() => {
    if (opened.current === null || !results.length) return;
    perfMark('screen', opened.current, { stations: results.length }, 'live');
    opened.current = null;
  }, [results]);
  const selected = selectedId ? stations.find((station) => station.id === selectedId) ?? null : null;

  // Tonight: the guide of the first channels of the list, read once per list and evening.
  const evening = useMemo(() => tonightWindow(new Date(clock)), [clock]);
  const tonightStations = useMemo(() => results.slice(0, TONIGHT_STATIONS), [results]);
  const tonightKey = `${tonightStations.map((station) => station.id).join(',')}|${evening.from.getHours()}`;
  useEffect(() => {
    if (mode !== 'tonight') return;
    let active = true;
    void guideBetween(tonightStations, evening.from, evening.to, TONIGHT_STATIONS).then((schedule) => { if (active) setTonight({ key: tonightKey, schedule }); }).catch(() => { if (active) setTonight({ key: tonightKey, schedule: new Map() }); });
    return () => { active = false; };
  }, [mode, tonightKey, tonightStations, evening]);
  const tonightItems = useMemo(() => tonight ? tonightProgrammes(tonightStations, tonight.schedule, evening.from, evening.to) : [], [tonight, tonightStations, evening]);

  // A FlatList keeps its first viewability callback: it must not change between renders.
  const [onViewable] = useState(() => ({ viewableItems }: { viewableItems: ViewToken<LiveStation>[] }) => {
    want(viewableItems.flatMap((token) => token.item ? [token.item] : []));
  });
  const play = (variant: LiveVariant) => {
    setSelectedId(null);
    preferences.setLastFocusedChannel(variant.playlistId, variant.id);
    router.push({ pathname: '/player/[channelId]', params: { channelId: variant.id } });
  };
  const playStation = (station: LiveStation) => play(bestLiveVariant(station, preferredLanguages, connection.mode, liveCatalogPreferences.health()));
  const changeMode = (next: LiveMode) => { if (next === 'guide') router.navigate('/(tabs)/guide'); else setMode(next); };
  const toggleFavorite = async () => {
    if (!selected) return;
    const favorite = !selected.isFavorite;
    const ids = selected.variants.map((variant) => variant.id);
    const changes = new Set(ids);
    const mark = (value: boolean) => setCatalog((current) => current && ({ ...current, stations: current.stations.map((station) => {
      if (station.id !== selected.id) return station;
      const variants = station.variants.map((variant) => changes.has(variant.id) ? { ...variant, isFavorite: value } : variant);
      return { ...station, variants, isFavorite: variants.some((variant) => variant.isFavorite) };
    }) }));
    // Shown at once: during an import the write waits its turn behind the catalog's, seconds at times.
    mark(favorite);
    showToast(favorite ? tx('Ajouté à Mes favoris', 'Added to My favorites') : tx('Retiré de Mes favoris', 'Removed from My favorites'));
    try {
      const db = await getDatabase();
      // One station may have hundreds of fallback streams. Keep within SQLite's
      // binding limit while committing the entire favorite operation atomically.
      await db.withExclusiveTransactionAsync(async (db) => {
        for (let offset = 0; offset < ids.length; offset += 500) {
          const chunk = ids.slice(offset, offset + 500);
          await db.runAsync(`UPDATE channels SET is_favorite = ? WHERE id IN (${chunk.map(() => '?').join(',')})`, favorite ? 1 : 0, ...chunk);
        }
      });
    } catch {
      mark(!favorite);
      showToast(tx('Impossible de modifier les favoris.', 'Unable to update favorites.'));
    }
  };
  const activeEntries = ([
    ['country', filters.country && localizedCountryName(filters.country, language)], ['network', filters.network],
    ['language', filters.language && localizedLanguageName(filters.language, language)],
    ['quality', filters.quality?.toUpperCase()], ['playlistId', filters.playlistId && (sourceNames.get(filters.playlistId) ?? filters.playlistId)],
    ['category', filters.category], ['recent', filters.recent && tx('Récentes', 'Recent')],
  ] as [keyof LiveFilters, string | false | undefined][]).filter((entry): entry is [keyof LiveFilters, string] => typeof entry[1] === 'string' && Boolean(entry[1]));
  const removeFilter = (key: keyof LiveFilters) => setFilters((value) => { const next = { ...value }; delete next[key]; return next; });
  const formatCount = (value: number) => value.toLocaleString(localeOf(language));
  const clearAll = () => { setFilters({}); setQuery(''); };
  const describe = filters.theme ? contentThemeLabel(filters.theme, language) : filters.favorites ? tx('Favoris', 'Favorites') : null;

  const stationsTitle = playlistId ? sourceNames.get(playlistId) ?? tx('Chaînes', 'Channels') : tx('Direct', 'Live');
  const modeOptions: { key: LiveMode; label: string }[] = [{ key: 'now', label: tx('Maintenant', 'Now') }, { key: 'tonight', label: tx('Ce soir', 'Tonight') }, { key: 'guide', label: tx('Guide', 'Guide') }];
  // One tap away on a phone: favourites, the viewer's countries and the themes watched most (sport first).
  const openMatches = () => router.push('/matches' as Href);
  const toggleTheme = (theme: ContentThemeId) => setFilters((value) => ({ ...value, theme: value.theme === theme ? undefined : theme }));
  const quickChips: FilterChipItem[] = [
    { key: 'favorites', label: tx('Favoris', 'Favorites'), active: Boolean(filters.favorites), onPress: () => setFilters((value) => ({ ...value, favorites: value.favorites ? undefined : true })) },
    { key: 'sports', label: contentThemeLabel('sports', language), active: filters.theme === 'sports', onPress: () => toggleTheme('sports') },
    { key: 'matches', label: tx('Matchs', 'Matches'), active: false, onPress: openMatches },
    ...(choices.countries.length > 0 ? [{ key: 'countries', label: choices.countries.length === 1 ? localizedCountryName(choices.countries[0]!, language) : tx('Mes pays', 'My countries'), active: Boolean(filters.countries?.length), onPress: () => setFilters((value) => ({ ...value, countries: value.countries?.length ? undefined : choices.countries })) }] : []),
    ...(['news', 'kids', 'cinema'] as ContentThemeId[]).map((theme) => ({ key: theme, label: contentThemeLabel(theme, language), active: filters.theme === theme, onPress: () => toggleTheme(theme) })),
  ];
  const header = <View style={styles.listHeader}>
    <View style={styles.resultRow}>
      <Text accessibilityLiveRegion="polite" style={styles.resultCount}>{mode === 'now'
        ? tx(`${formatCount(results.length)} chaînes${describe ? ` · ${describe}` : ''}`, `${formatCount(results.length)} channels${describe ? ` · ${describe}` : ''}`)
        : tx(`Ce soir, de ${evening.from.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })} à ${evening.to.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}`, `Tonight, ${evening.from.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })} to ${evening.to.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}`)}</Text>
      {refreshing && <ActivityIndicator color={colors.accent} size="small" />}
      {rows && <FocusableCard accessibilityLabel={tx('Vérifier les chaînes importées', 'Check imported channels')} accessibilityRole="button" onPress={() => setShowInventory(true)} still style={styles.link} testID="live-inventory"><Text style={styles.linkText}>{tx('Détails', 'Details')}</Text></FocusableCard>}
    </View>
    {rows && mode === 'now' && !searchMode && <FilterBar chips={quickChips} testID="live-quick" />}
    {mode === 'now' && noFavorite && !searchMode && <Text testID="live-favorite-hint" style={styles.hint}>{Platform.isTV ? tx('Maintenez OK sur une chaîne pour l’ajouter à vos favoris', 'Hold OK on a channel to add it to your favorites') : tx('Appui long sur une chaîne pour l’ajouter à vos favoris', 'Long-press a channel to add it to your favorites')}</Text>}
    {activeEntries.length > 0 && <View style={styles.resultRow}>{activeEntries.map(([key, label]) => <FilterChip key={key} active label={`${label}  ✕`} onPress={() => removeFilter(key)} />)}{activeEntries.length > 1 && <FilterChip active={false} label={tx('Tout effacer', 'Clear all')} onPress={clearAll} />}</View>}
  </View>;
  const noMatch = <EmptyState title={tx('Aucune chaîne pour ces critères', 'No channels match these filters')} detail={tx('Essayez un autre nom ou retirez les filtres. Votre catalogue complet reste accessible.', 'Try another name or remove filters. Your complete catalog remains accessible.')} action={<ActionButton label={tx('Afficher toutes les chaînes', 'Show all channels')} onPress={clearAll} />} />;

  return <Screen navigation><View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.root}>
    {rows && !searchMode && <>
      <AppBar actions={[
        { icon: 'search-outline', label: tx('Rechercher une chaîne', 'Search channels'), onPress: () => setSearchFocused(true), testID: 'live-search' },
        { icon: 'options-outline', label: tx('Filtres', 'Filters'), active: activeEntries.length > 0, badge: activeEntries.length || undefined, onPress: () => setFilterSheet('themes'), testID: 'live-filters' },
      ]} title={stationsTitle} />
      {!playlistId && <View style={{ paddingHorizontal: padding }}><Segmented onChange={changeMode} options={modeOptions} testID="live-mode" value={mode} /></View>}
    </>}
    <View style={[styles.top, rows && !searchMode && styles.topPhone, { paddingHorizontal: padding }]}>
      {!rows && <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.title}>{stationsTitle}</Text>
        {!playlistId && <LiveModeSwitch mode={mode} onChange={changeMode} />}
        <View style={styles.spacer} />
        <ActionButton accessibilityLabel={tx('Vérifier les chaînes importées', 'Check imported channels')} icon="information-circle-outline" label={tx('Catalogue', 'Catalog')} variant="secondary" onPress={() => setShowInventory(true)} />
      </View>}
      {/* A phone shows the field only while searching: the magnifier in the bar opens it. */}
      {(!rows || searchMode) && <View style={styles.searchRow}>
        <TextInput autoFocus={rows} onBlur={() => setSearchFocused(false)} onFocus={() => setSearchFocused(true)} returnKeyType="search" accessibilityLabel={tx('Rechercher dans toutes les chaînes', 'Search all channels')} autoCapitalize="none" autoCorrect={false} onChangeText={setQuery} placeholder={tx('Rechercher : beIN, TF1, Algérie, sport…', 'Search: beIN, BBC, Algeria, sports…')} placeholderTextColor={colors.textMuted} style={styles.search} value={query} />
        {searchMode && <FocusableCard accessibilityRole="button" onPress={() => { setQuery(''); setSearchFocused(false); Keyboard.dismiss(); }} still style={styles.cancel}><Text style={styles.cancelText}>{tx('Annuler', 'Cancel')}</Text></FocusableCard>}
      </View>}
      {!rows && <LiveQuickFilters filters={filters} myCountries={choices.countries} onChange={setFilters} onMatches={playlistId ? undefined : openMatches} onCountries={() => setFilterSheet('countries')} onMore={() => setFilterSheet('networks')} />}
      {connection.offline && <Text accessibilityRole="alert" style={styles.subtitle}>{tx('Hors ligne · catalogue enregistré disponible. La lecture nécessite une connexion.', 'Offline · saved catalog available. Playback requires a connection.')}</Text>}
      {error && <View accessibilityRole="alert" style={styles.errorRow}><Text style={styles.error}>{tx('Actualisation impossible. Le dernier catalogue reste disponible.', 'Unable to refresh. Your last catalog remains available.')}</Text><ActionButton variant="secondary" label={tx('Réessayer', 'Retry')} onPress={() => setGeneration((value) => value + 1)} /></View>}
    </View>
    {/* A catalog without channels kept while it reloads (a source just imported) is not an empty TV. */}
    {!catalog || (refreshing && stations.length === 0) ? <View style={styles.loading}><ActivityIndicator color={colors.accent} /><Text style={styles.subtitle}>{loadingStage === 'sources' ? tx('Lecture de vos sources…', 'Reading your sources…') : loadingStage === 'channels' ? tx('Chargement de vos chaînes…', 'Loading your channels…') : loadingStage === 'activity' ? tx('Préparation de vos favoris…', 'Preparing your favorites…') : tx('Organisation de votre télévision…', 'Organizing your television…')}</Text></View>
      : stations.length === 0 ? <EmptyState title={tx('Votre télévision commence ici', 'Your television starts here')} detail={tx('Ajoutez une source contenant des chaînes ou essayez le mode démonstration.', 'Add a source with channels or try demo mode.')} action={<ActionButton label={tx('Ajouter une source', 'Add a source')} onPress={() => router.push('/add-playlist')} />} />
        : mode === 'now' ? <FlatList removeClippedSubviews={!Platform.isTV} key={`now:${columns}`} data={families.shown} numColumns={columns} keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={[styles.grid, { gap, paddingHorizontal: padding }]} columnWrapperStyle={columns > 1 ? { gap } : undefined}
          initialNumToRender={columns * 3} maxToRenderPerBatch={columns * 2} windowSize={5} extraData={[guide, families]}
          onViewableItemsChanged={onViewable} viewabilityConfig={VIEWABILITY}
          ListHeaderComponent={header} ListEmptyComponent={noMatch}
          renderItem={({ item, index }) => {
            const known = guide.get(item.id);
            const versions = families.byStation.get(item.id)?.labels;
            if (rows) return <LiveNowRow loading={!known} now={clock} onLongPress={() => longPress(item)} onPress={() => playStation(item)} tile={{ station: item, now: known?.now ?? null, next: known?.next ?? null }} versions={versions} />;
            return <LiveNowCard autoFocus={index === 0} loading={!known} now={clock} onLongPress={() => longPress(item)} onPress={() => playStation(item)} showNext versions={versions}
              tile={{ station: item, now: known?.now ?? null, next: known?.next ?? null }} width={cardWidth} />;
          }} />
          : <FlatList removeClippedSubviews={!Platform.isTV} key={`tonight:${columns}`} data={tonightItems} numColumns={columns} keyExtractor={(item) => `${item.station.id}:${item.slot.startsAt}`}
            contentContainerStyle={[styles.grid, { gap, paddingHorizontal: padding }]} columnWrapperStyle={columns > 1 ? { gap } : undefined}
            initialNumToRender={columns * 3} maxToRenderPerBatch={columns * 2} windowSize={5}
            ListHeaderComponent={header}
            ListEmptyComponent={!tonight || tonight.key !== tonightKey ? <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>
              : <EmptyState icon="calendar-outline" title={tx('Aucun programme annoncé ce soir', 'No programme listed tonight')} detail={tx('Le guide vient de vos sources : ces chaînes n’en fournissent pas pour ce soir. Essayez Toutes les chaînes ou un autre thème.', 'The guide comes from your sources: these channels provide none for tonight. Try All channels or another theme.')} />}
            renderItem={({ item, index }) => <ProgrammeCard autoFocus={index === 0} now={clock} onPress={() => Date.parse(item.slot.startsAt) <= clock ? playStation(item.station) : setSelectedId(item.station.id)} slot={item.slot} station={item.station} width={cardWidth} />} />}
    {filterSheet && <LiveFilterSheet stations={stations} facets={facets} filters={activeFilters} initialSection={filterSheet} sourceNames={sourceNames} onChange={(value) => { const next = { ...value }; delete next.query; setFilters(next); }} onClose={() => setFilterSheet(null)} />}
    {familyOf && <LiveFamilySheet family={familyOf.family} chosen={familyOf.chosen} onClose={() => setFamilyOf(null)} onPlay={(station) => { setFamilyOf(null); playStation(station); }} onDetails={(station) => { setFamilyOf(null); setSelectedId(station.id); }} />}
    {selected && <LiveStationSheet key={selected.id} station={selected} preferredLanguages={preferredLanguages} qualityMode={connection.mode} onClose={() => setSelectedId(null)} onPlay={play} onFavorite={toggleFavorite} onCustomize={() => { setEditing(selected); setSelectedId(null); }} />}
    {editing && <LiveChannelEditor station={editing} countries={facets.countries.map(item => item.value)} languages={facets.languages.map(item => item.value)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setGeneration(value => value + 1); }} />}
    {showInventory && <LiveModal title={tx('Votre catalogue, en toute transparence', 'Your catalog, clearly counted')} onClose={() => setShowInventory(false)}><ScrollView contentContainerStyle={styles.section}><Text style={styles.collectionTitle}>{tx(`${formatCount(stations.length)} chaînes regroupées`, `${formatCount(stations.length)} grouped channels`)}</Text><Text style={styles.subtitle}>{tx('Les versions de qualité et de langue sont regroupées. Aucun flux importé n’est supprimé par ce classement. Les pays et langues non précisés restent accessibles dans Toutes les chaînes.', 'Quality and language variants are grouped. No imported stream is removed by this organization. Channels with unspecified countries or languages remain accessible in All channels.')}</Text>{catalog?.sources.filter((source) => !playlistId || source.id === playlistId).map((source) => <View key={source.id} style={styles.inventorySource}><Text style={styles.collectionTitle}>{source.name}</Text><Text style={styles.subtitle}>{tx(`${formatCount(source.imported)} flux en base · ${formatCount(source.expected)} annoncés lors du dernier import`, `${formatCount(source.imported)} stored streams · ${formatCount(source.expected)} reported during last import`)}</Text>{source.imported !== source.expected && <Text style={styles.error}>{tx('Écart détecté : actualisez cette source depuis la bibliothèque.', 'Count mismatch: refresh this source from the library.')}</Text>}</View>)}<Text style={styles.subtitle}>{tx('Une chaîne reste introuvable ? Actualisez la source dans Bibliothèque et vérifiez ses dossiers fournisseur. Une chaîne absente du fournisseur ne peut pas être ajoutée automatiquement.', 'Still missing a channel? Refresh the source in Library and check its provider folders. A channel absent from the provider cannot be added automatically.')}</Text><ActionButton label={tx('Gérer et actualiser mes sources', 'Manage and refresh my sources')} onPress={() => { setShowInventory(false); router.push('/(tabs)/library'); }} /></ScrollView></LiveModal>}
  </View></Screen>;
}

const styles = StyleSheet.create({
  root: { flex: 1, minWidth: 0 },
  top: { gap: spacing.sm + 2, paddingBottom: spacing.sm, paddingTop: Platform.isTV ? spacing.lg : 14 },
  titleRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  title: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '700' },
  topPhone: { paddingTop: spacing.sm },
  link: { backgroundColor: 'transparent', justifyContent: 'center', marginLeft: 'auto', minHeight: 36, paddingHorizontal: spacing.xs },
  linkText: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600', textDecorationLine: 'underline' },
  cancel: { backgroundColor: 'transparent', justifyContent: 'center', minHeight: 44, paddingHorizontal: spacing.sm },
  cancelText: { color: colors.accent, fontSize: textScale.body, fontWeight: '600' },
  spacer: { flexGrow: 1 },
  searchRow: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  search: { backgroundColor: colors.surfaceRaised, borderRadius: radii.pill, color: colors.text, flex: 1, fontSize: textScale.body, minHeight: 48, minWidth: 0, padding: 12 },
  grid: { paddingBottom: 110, paddingTop: 4 },
  listHeader: { gap: spacing.sm, marginBottom: spacing.xs },
  resultRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  resultCount: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  hint: { color: colors.textMuted, fontSize: textScale.meta },
  section: { gap: 14 },
  subtitle: { color: colors.textMuted, flexShrink: 1, fontSize: textScale.label, lineHeight: 21 },
  collectionTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  errorRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  error: { color: colors.danger, flexShrink: 1, fontSize: textScale.meta },
  loading: { alignItems: 'center', flex: 1, gap: spacing.md, justifyContent: 'center', minHeight: 160 },
  inventorySource: { backgroundColor: colors.surfaceRaised, borderRadius: radii.md, gap: 8, padding: 16 },
});
