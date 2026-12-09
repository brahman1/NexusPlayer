import Ionicons from '@expo/vector-icons/Ionicons';
import { useScreenSize } from '../theme/screen';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { FocusableCard } from '../components/FocusableCard';
import { perfMark } from '../services/perfMarkers';
import { airingLabel } from '../services/airingTime';
import { groupSearchResults } from '../services/searchRanking';
import { searchIdeas } from '../services/searchIdeas';
import { experience } from '../storage/experience';
import { preferences } from '../storage/preferences';
import { MediaPoster } from '../components/MediaCards';
import { Text } from '../components/NexusText';
import { ContentRail, EmptyState, FilterChip, LoadingSkeleton } from '../components/NexusUI';
import { MediaSearchHint, usePendingMedia } from '../components/MediaPending';
import { Screen } from '../components/Screen';
import { ListRow } from '../components/ui';
import { RevealProvider, useFocusReveal } from '../hooks/useFocusReveal';
import { useI18n } from '../i18n';
import { DiscoveryRepository, type SearchResult } from '../repositories/DiscoveryRepository';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
import { colors, layout, radii, spacing, typography } from '../theme/tokens';
import { latestOnly } from '../utils/latestOnly';

const repository = new DiscoveryRepository();
const textScale = Platform.isTV ? typography.tv : typography.mobile;

/** The on-screen keyboard of TVs: typing with the remote's arrows, without the system keyboard. */
export const KEYBOARD_KEYS = [...'abcdefghijklmnopqrstuvwxyz0123456789'];
const KEYS_PER_ROW = 6;

const ideasForViewer = () => searchIdeas({ themes: preferences.getPreferredThemes(), languages: preferences.getPreferredLanguages() });

export function SearchScreen() {
  const { tx } = useI18n();
  const router = useRouter();
  const tv = Platform.isTV;
  const { compact, gutter } = useScreenSize();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  // When the results were read: programmes say `En direct` or their time from then.
  const [resultsAt, setResultsAt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  // A suggestion disappears once chosen: the remote's focus then goes to the first result.
  const [focusResults, setFocusResults] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const { anchor, reveal } = useFocusReveal(scroll);
  // One search at a time: words typed during a search replace each other, only the last one runs.
  const search = useMemo(() => latestOnly((text: string) => repository.search(text)), []);
  // Before anything is typed: the searches that led somewhere, then ideas from the viewer's languages and tastes.
  const [recent, setRecent] = useState(() => experience.recentSearches());
  const [ideas, setIdeas] = useState(ideasForViewer);
  useEffect(() => subscribeCatalogInvalidation(() => { setRevision((value) => value + 1); setRecent(experience.recentSearches()); setIdeas(ideasForViewer()); }), []);
  useEffect(() => {
    if (query.trim().length < 2) return;
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true); setError(false);
      const startedAt = Date.now();
      void search(query.trim()).then((items) => { perfMark('results', startedAt, { letters: query.trim().length }, 'search'); if (active && items) { setResults(items); setResultsAt(Date.now()); } })
        .catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    }, 220);
    return () => { active = false; clearTimeout(timer); };
  }, [query, revision, search]);

  const changeQuery = (value: string) => { setQuery(value); if (value.trim().length < 2) { setResults([]); setLoading(false); } };
  const typeKey = (key: string) => { setFocusResults(false); changeQuery(`${query}${key}`); };
  const remember = () => { experience.rememberSearch(query); setRecent(experience.recentSearches()); };
  const pick = (text: string) => { setFocusResults(tv); changeQuery(text); };
  const openResult = (item: SearchResult) => {
    remember();
    if (item.kind === 'programme') {
      if (item.channelId) router.push({ pathname: '/player/[channelId]', params: { channelId: item.channelId } });
      else router.push('/(tabs)/guide');
    }
    if (item.kind === 'channel') router.push({ pathname: '/player/[channelId]', params: { channelId: item.id } });
    if (item.kind === 'episode') router.push({ pathname: '/watch/episode/[id]', params: { id: item.id } });
    if (item.kind === 'movie' || item.kind === 'series') router.push({ pathname: '/media/[kind]/[id]', params: { kind: item.kind, id: item.id } });
  };

  const titles: Record<SearchResult['kind'], string> = {
    channel: tx('Chaînes en direct', 'Live channels'), programme: tx('Programmes', 'Programmes'),
    movie: tx('Films', 'Movies'), series: tx('Séries', 'Series'), episode: tx('Épisodes', 'Episodes'),
  };
  const groups = groupSearchResults(results);
  const posterWidth = tv ? 112 : compact ? 116 : 140;
  const tileWidth = tv ? 200 : compact ? 168 : 200;
  const searching = query.trim().length >= 2;
  // A search with no film or series while they are not loaded says why, once the results are in.
  const pendingMedia = usePendingMedia()[0];

  const input = <TextInput accessibilityLabel={tx('Rechercher', 'Search')} autoCapitalize="none" autoCorrect={false} autoFocus={!tv} onChangeText={changeQuery} onSubmitEditing={remember}
    placeholder={tx('Titre, chaîne, sport, langue…', 'Title, channel, sport, language…')} placeholderTextColor={colors.textMuted} returnKeyType="search" style={styles.input} value={query} />;

  // A phone: the last five searches as a short list, nothing else. A TV keeps chips and ideas: typing with
  // the remote costs four times the keys, a ready-made search saves most of them.
  const phoneRecent = !tv && recent.length > 0 && <View style={styles.suggestions} testID="search-recent">
    <View style={styles.recentHeader}>
      <Text style={styles.recentTitle}>{tx('Recherches récentes', 'Recent searches')}</Text>
      <FocusableCard accessibilityRole="button" onPress={() => { experience.forgetSearches(); setRecent([]); }} still style={styles.clear}><Text style={styles.clearText}>{tx('Effacer', 'Clear')}</Text></FocusableCard>
    </View>
    {recent.slice(0, 5).map((text) => <ListRow icon="time-outline" key={text} onPress={() => pick(text)} testID={`recent-${text}`} title={text} />)}
  </View>;
  const suggestions = tv ? <>
    {recent.length > 0 && <View style={styles.suggestions}>
      <Text style={styles.groupTitle}>{tx('Recherches récentes', 'Recent searches')}</Text>
      <View style={styles.chips}>
        {recent.map((text) => <FilterChip active={false} key={text} label={text} onPress={() => pick(text)} />)}
        <FilterChip active={false} label={tx('Effacer', 'Clear')} onPress={() => { experience.forgetSearches(); setRecent([]); }} />
      </View>
    </View>}
    <View style={styles.suggestions}>
      <Text style={styles.groupTitle}>{tx('Idées de recherche', 'Search ideas')}</Text>
      <View style={styles.chips}>{ideas.map(([french, english]) => { const label = tx(french, english); return <FilterChip active={false} key={french} label={label} onPress={() => pick(label)} />; })}</View>
    </View>
  </> : phoneRecent;

  const body = error ? <EmptyState icon="alert-circle-outline" title={tx('Recherche indisponible', 'Search unavailable')} detail={tx('Modifiez votre recherche pour réessayer.', 'Edit your search to try again.')} />
    : !searching ? <>{!tv && recent.length === 0 && <EmptyState icon="search-outline" title={tx('Que voulez-vous regarder ?', 'What would you like to watch?')} detail={tx('Tapez au moins deux lettres : chaînes, programmes, films et séries s’affichent au fil de la saisie.', 'Type at least two letters: channels, programmes, movies and series appear as you type.')} />}{suggestions}</>
    : loading && results.length === 0 ? <LoadingSkeleton />
    : groups.length === 0 ? <EmptyState icon="search-outline" title={tx('Aucun résultat', 'No results')} detail={tx('Essayez un mot plus court, ou une autre orthographe.', 'Try a shorter word, or another spelling.')} />
    // A phone lists channels, programmes and episodes one under the other, like a contact list: a long row
    // of tiles to swipe through was harder to read. Movies and series keep their posters.
    : <>{groups.map((group, groupIndex) => compact && group.kind !== 'movie' && group.kind !== 'series'
      ? <View key={group.kind} style={styles.rowGroup}>
        <Text accessibilityRole="header" style={styles.groupTitle}>{titles[group.kind]}</Text>
        {group.items.slice(0, 12).map((item) => <ResultRow item={item} key={`${item.kind}:${item.id}`} now={resultsAt} onPress={() => openResult(item)} />)}
      </View>
      : <ContentRail data={group.items} key={group.kind} keyExtractor={(item) => `${item.kind}:${item.id}`} subtitle={group.items.length > 1 ? tx(`${group.items.length} résultats`, `${group.items.length} results`) : tx(`${group.items.length} résultat`, `${group.items.length} result`)} title={titles[group.kind]}
      renderItem={({ item, index }) => item.kind === 'movie' || item.kind === 'series'
        ? <MediaPoster autoFocus={focusResults && groupIndex === 0 && index === 0} focusKey={`search:${item.kind}:${item.id}`} imageUrl={item.imageUrl ?? null} onPress={() => openResult(item)} title={item.title} width={posterWidth} />
        : <ResultTile autoFocus={focusResults && groupIndex === 0 && index === 0} item={item} now={resultsAt} onPress={() => openResult(item)} width={tileWidth} />} />)}</>;

  return <Screen navigation>
    <View style={[styles.screen, tv && styles.screenTv, { paddingHorizontal: gutter }]}>
      {tv && <View style={styles.keyboardColumn}>
        <Text accessibilityRole="header" style={styles.pageTitle}>{tx('Recherche', 'Search')}</Text>
        {input}
        <View accessibilityLabel={tx('Clavier', 'Keyboard')} style={styles.keyboard}>
          {KEYBOARD_KEYS.map((key, index) => <FocusableCard accessibilityLabel={key} autoFocus={index === 0} key={key} onPress={() => typeKey(key)} still style={styles.key}><Text style={styles.keyText}>{key}</Text></FocusableCard>)}
          <FocusableCard accessibilityLabel={tx('Espace', 'Space')} onPress={() => typeKey(' ')} still style={[styles.key, styles.keyWide]}><Text style={styles.keyLabel}>{tx('Espace', 'Space')}</Text></FocusableCard>
          <FocusableCard accessibilityLabel={tx('Effacer une lettre', 'Delete a letter')} onPress={() => changeQuery(query.slice(0, -1))} still style={[styles.key, styles.keyWide]}><Ionicons color={colors.text} name="backspace-outline" size={22} /></FocusableCard>
          <FocusableCard accessibilityLabel={tx('Tout effacer', 'Clear all')} onPress={() => changeQuery('')} still style={[styles.key, styles.keyWide]}><Text style={styles.keyLabel}>{tx('Effacer', 'Clear')}</Text></FocusableCard>
        </View>
        <Text style={styles.hint}>{tx('OK sur le champ : clavier et dictée de la TV', 'OK on the field: TV keyboard and voice')}</Text>
      </View>}
      <View style={styles.results}>
        {!tv && <><Text accessibilityRole="header" style={styles.pageTitle}>{tx('Recherche', 'Search')}</Text>{input}</>}
        <RevealProvider value={reveal}>
          <ScrollView contentContainerStyle={styles.resultsContent} keyboardShouldPersistTaps="handled" ref={scroll}>
            <View ref={anchor} />
            {searching && <Text accessibilityLiveRegion="polite" style={styles.status}>{loading ? tx('Recherche…', 'Searching…') : results.length > 1 ? tx(`${results.length} résultats pour « ${query.trim()} »`, `${results.length} results for “${query.trim()}”`) : tx(`${results.length} résultat pour « ${query.trim()} »`, `${results.length} result for “${query.trim()}”`)}</Text>}
            {body}
            {searching && !error && pendingMedia && !groups.some((group) => group.kind === 'movie' || group.kind === 'series') && <MediaSearchHint source={pendingMedia} />}
          </ScrollView>
        </RevealProvider>
      </View>
    </View>
  </Screen>;
}

/** A channel, programme or episode result: logo (or icon), title and what it is. */
/** A phone result: logo on the left, then the name and when or where it airs. */
function ResultRow({ item, now, onPress }: { item: SearchResult; now: number; onPress: () => void }) {
  const { language, tx } = useI18n();
  const [failed, setFailed] = useState(false);
  const icon = item.kind === 'programme' ? 'calendar-outline' : item.kind === 'episode' ? 'albums-outline' : 'tv-outline';
  const airing = item.startsAt ? airingLabel(Date.parse(item.startsAt), item.endsAt ? Date.parse(item.endsAt) : null, now, language) : null;
  const detail = airing ? [airing, item.subtitle].filter(Boolean).join(' · ') : item.subtitle ?? (item.kind === 'channel' ? tx('Chaîne en direct', 'Live channel') : null);
  return <FocusableCard accessibilityLabel={[item.title, detail].filter(Boolean).join(', ')} accessibilityRole="button" focusKey={`search:${item.kind}:${item.id}`} onPress={onPress} still style={styles.row}>
    <View style={styles.rowArt}>{item.imageUrl && !failed ? <Image accessible={false} contentFit="contain" onError={() => setFailed(true)} source={{ uri: item.imageUrl }} style={styles.rowLogo} /> : <Ionicons color={colors.textMuted} name={icon} size={22} />}</View>
    <View style={styles.rowText}>
      <Text numberOfLines={1} style={styles.rowTitle}>{item.title}</Text>
      {detail && <Text numberOfLines={1} style={styles.tileMeta}>{detail}</Text>}
    </View>
  </FocusableCard>;
}

function ResultTile({ autoFocus, item, now, onPress, width }: { autoFocus?: boolean; item: SearchResult; now: number; onPress: () => void; width: number }) {
  const { language, tx } = useI18n();
  const [failed, setFailed] = useState(false);
  const icon = item.kind === 'programme' ? 'calendar-outline' : item.kind === 'episode' ? 'albums-outline' : 'tv-outline';
  // A programme or a match says when it airs, then on which channel: `En direct · TF1`, `Demain 21:00 · beIN SPORTS 1`.
  const airing = item.startsAt ? airingLabel(Date.parse(item.startsAt), item.endsAt ? Date.parse(item.endsAt) : null, now, language) : null;
  const detail = airing ? [airing, item.subtitle].filter(Boolean).join(' · ')
    : item.subtitle ?? (item.kind === 'channel' ? tx('Chaîne en direct', 'Live channel') : item.kind === 'programme' ? tx('Dans le guide', 'In the guide') : null);
  return <FocusableCard accessibilityLabel={[item.title, detail].filter(Boolean).join(', ')} accessibilityRole="button" autoFocus={autoFocus} focusKey={`search:${item.kind}:${item.id}`} onPress={onPress} style={[styles.tile, { width }]}>
    <View style={styles.tileArt}>{item.imageUrl && !failed ? <Image accessible={false} contentFit="contain" onError={() => setFailed(true)} source={{ uri: item.imageUrl }} style={styles.tileLogo} /> : <Ionicons color={colors.textMuted} name={icon} size={30} />}</View>
    <Text numberOfLines={2} style={styles.tileTitle}>{item.title}</Text>
    {detail && <Text numberOfLines={1} style={styles.tileMeta}>{detail}</Text>}
  </FocusableCard>;
}

const KEY = Platform.isTV ? 44 : 40;
const styles = StyleSheet.create({
  screen: { flex: 1, gap: spacing.md, paddingTop: Platform.isTV ? layout.tvSafeAreaVertical : spacing.md },
  screenTv: { flexDirection: 'row', gap: spacing.xl },
  keyboardColumn: { gap: spacing.md, width: KEY * KEYS_PER_ROW + spacing.xs * (KEYS_PER_ROW - 1) },
  pageTitle: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '700' },
  input: { backgroundColor: colors.surfaceRaised, borderRadius: Platform.isTV ? radii.md : radii.pill, color: colors.text, fontSize: textScale.body, minHeight: Platform.isTV ? layout.tvTargetHeight : 48, paddingHorizontal: spacing.md },
  keyboard: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  key: { alignItems: 'center', height: KEY, justifyContent: 'center', minHeight: 0, padding: 0, width: KEY },
  keyWide: { width: KEY * 2 + spacing.xs },
  keyText: { color: colors.text, fontSize: textScale.label, fontWeight: '600', textTransform: 'uppercase' },
  keyLabel: { color: colors.text, fontSize: textScale.meta, fontWeight: '600' },
  hint: { color: colors.textMuted, fontSize: textScale.meta },
  results: { flex: 1, gap: spacing.md, minWidth: 0 },
  resultsContent: { gap: spacing.lg, paddingBottom: 96 },
  status: { color: colors.textMuted, fontSize: textScale.meta },
  suggestions: { gap: spacing.sm },
  recentHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  recentTitle: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  clear: { backgroundColor: 'transparent', justifyContent: 'center', minHeight: 36, paddingHorizontal: spacing.xs },
  clearText: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600', textDecorationLine: 'underline' },
  groupTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tile: { gap: spacing.xs, padding: spacing.sm },
  rowGroup: { gap: 2 },
  row: { alignItems: 'center', backgroundColor: 'transparent', flexDirection: 'row', gap: spacing.md, minHeight: 60, paddingHorizontal: 0, paddingVertical: 6 },
  rowArt: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.sm, height: 44, justifyContent: 'center', width: 64 },
  rowLogo: { height: 32, width: 54 },
  rowText: { flex: 1, gap: 2, minWidth: 0 },
  rowTitle: { color: colors.text, fontSize: textScale.cardTitle, fontWeight: '600' },
  tileArt: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.md, height: 96, justifyContent: 'center' },
  tileLogo: { height: '70%', width: '70%' },
  tileTitle: { color: colors.text, fontSize: textScale.label, fontWeight: '600' },
  tileMeta: { color: colors.textMuted, fontSize: textScale.meta },
});
