import Ionicons from '@expo/vector-icons/Ionicons';
import { useScreenSize } from '../theme/screen';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { focusMemory } from '../navigation/focusMemory';
import { episodeTitles } from '../services/episodeNames';
import { localizedGenres } from '../services/genreLabels';
import { LinearGradient } from 'expo-linear-gradient';
import { RevealProvider, useFocusReveal } from '../hooks/useFocusReveal';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { Text } from '../components/NexusText';
import { FocusableCard } from '../components/FocusableCard';
import { ActionButton, ContentRail, EmptyState, FilterChip } from '../components/NexusUI';
import { RoundButton, Segmented } from '../components/ui';
import { showToast } from '../components/Toast';
import { Screen } from '../components/Screen';
import { DiscoveryRepository } from '../repositories/DiscoveryRepository';
import { WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { prefetchXtreamMedia, syncXtreamMovieDetails, syncXtreamSeriesEpisodes } from '../services/xtreamImportService';
import { versionLabel, versionLabels } from '../services/mediaCopies';
import { plausibleYear, runtimeLabel } from '../services/homeFeed';
import { colors, gradients, layout, radii, spacing, typography } from '../theme/tokens';
import { useI18n, type AppLanguage } from '../i18n';
import type { Movie, Series } from '../types/domain';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { perfMark } from '../services/perfMarkers';
import { MediaOrganization } from '../components/MediaOrganization';
import { MediaPoster } from '../components/MediaCards';
import { recommendationRepository } from '../repositories/RecommendationRepository';

const discovery = new DiscoveryRepository();
const progressRepository = new WatchProgressRepository();
const textScale = Platform.isTV ? typography.tv : typography.mobile;
type EpisodeRow = Awaited<ReturnType<DiscoveryRepository['episodes']>>[number];
type Version = Awaited<ReturnType<typeof aggregationRepository.sources>>[number];

export { versionLabel };

type Alternative = { id: string; label: string; count: number };
/** Versions tried when the one opened lists no episode: each may have to be downloaded first. */
const ALTERNATIVES_TRIED = 3;

/**
 * Some versions of a series list no episode at their source. The first of three others that does is
 * offered instead of a dead end: the viewer chose this version, so it is never left for them.
 */
async function versionWithEpisodes(id: string, language: AppLanguage): Promise<Alternative | null> {
  const versions = await aggregationRepository.sources('series', id);
  const labels = versionLabels(versions, language);
  const others = versions.map((version, index) => ({ version, label: labels[index]! })).filter(({ version }) => version.legacyKind === 'series' && version.legacyId !== id).slice(0, ALTERNATIVES_TRIED);
  for (const { version, label } of others) {
    try {
      let count = (await discovery.episodes(version.legacyId)).length;
      if (count === 0 && await syncXtreamSeriesEpisodes(version.legacyId) > 0) count = (await discovery.episodes(version.legacyId)).length;
      if (count > 0) return { id: version.legacyId, label, count };
    } catch { /* This version's source did not answer: the next one is tried. */ }
  }
  return null;
}

export function seasonLabel(season: number, tx: (fr: string, en: string) => string) {
  return season < 0 ? tx('Saison inconnue', 'Unknown season') : season === 0 ? tx('Épisodes spéciaux', 'Specials') : tx(`Saison ${season}`, `Season ${season}`);
}

export function MediaDetailScreen() {
  const { tx, language } = useI18n();
  const { kind, id } = useLocalSearchParams<{ kind: 'movie' | 'series'; id: string }>();
  // A fiche opened anew starts at its top: the card focused the last time it was open (a similar title,
  // twenty presses down) is only found again when coming back to it.
  useState(() => { for (const path of [`/media/${kind}/${id}`, `/media/${kind}/${encodeURIComponent(id ?? '')}`]) focusMemory.forget(path); });
  const router = useRouter();
  const { compact } = useScreenSize();
  const [item, setItem] = useState<Movie | Series | null>(null);
  // The episodes of the series shown: those of the previous one are never kept while the next ones load.
  // `alternative`: another version with episodes, offered when this one has none ('searching' meanwhile).
  const [episodesFor, setEpisodesFor] = useState<{ id: string; rows: EpisodeRow[]; resumeId: string | null; status: 'loading' | 'ready' | 'error'; alternative?: Alternative | 'searching' | null } | null>(null);
  const [episodesAttempt, setEpisodesAttempt] = useState(0);
  const [hasMovieProgress, setHasMovieProgress] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedSeason, setSelectedSeason] = useState<number | null>(null);
  const [organize, setOrganize] = useState(false);
  const [revision, setRevision] = useState(0);
  const [identity, setIdentity] = useState<Awaited<ReturnType<typeof aggregationRepository.presentation>>>(null);
  const [similarFor, setSimilarFor] = useState<{ id: string; items: (Movie | Series)[] } | null>(null);
  const [versionsFor, setVersionsFor] = useState<{ id: string; items: Version[] } | null>(null);
  const list = useRef<FlatList<EpisodeRow>>(null);
  const { anchor, reveal } = useFocusReveal(list);
  // "More like this": same franchise, then shared categories; computed locally, never blocks the screen.
  useEffect(() => {
    let active = true;
    const canonicalId = identity?.canonicalId;
    if (canonicalId) void recommendationRepository.similar(canonicalId, 18).then((ids) => kind === 'movie' ? discovery.rankedMovies(ids) : discovery.rankedSeries(ids)).then((items) => { if (active) setSimilarFor({ id: canonicalId, items }); }).catch(() => undefined);
    return () => { active = false; };
  }, [identity?.canonicalId, kind]);
  // The versions of the title (language, quality), read apart: they never delay the page.
  useEffect(() => {
    let active = true;
    if (id) void aggregationRepository.sources(kind, id).then((items) => { if (active) setVersionsFor({ id, items }); }).catch(() => undefined);
    return () => { active = false; };
  }, [id, kind, revision]);

  useEffect(() => {
    if (!id) return;
    let active=true;
    const load = async () => {
      const startedAt = Date.now();
      const currentIdentity=await aggregationRepository.presentation(kind,id);
      perfMark('header', startedAt, undefined, 'detail');
      if(!active)return;
      setIdentity(currentIdentity);setLoading(true);
      if (kind === 'movie') {
        const movie = await discovery.movieById(id);
        perfMark('movie', startedAt, undefined, 'detail');
        if(!active)return;
        setItem(movie);
        if (movie) void prefetchXtreamMedia(movie.playlistId, movie.streamUrl).catch(() => undefined);
        // Genre, plot and backdrop come from the provider on first opening; never blocks the screen.
        if (movie) void syncXtreamMovieDetails(id).then(async fetched => { if (!fetched || !active) return; const details = await discovery.movieById(id); if (active && details) setItem(details); }).catch(() => undefined);
        setHasMovieProgress(Boolean(await progressRepository.get(id, 'movie')));
        return;
      }
      const media = await discovery.seriesById(id);
      perfMark('series', startedAt, undefined, 'detail');
      if(!active)return;
      setItem(media);
    };
    load().catch(() => undefined).finally(() => {if(active)setLoading(false);});
    return ()=>{active=false;};
  }, [id, kind, revision]);

  // The episodes, read apart: the page shows at once. A series never opened before downloads them first;
  // they are shown as the source lists them, the catalog's classification taking them in afterwards.
  useEffect(() => {
    if (kind !== 'series' || !id) return;
    let active = true;
    const startedAt = Date.now();
    const load = async () => {
      let rows = await discovery.episodes(id);
      if (rows.length === 0 && await syncXtreamSeriesEpisodes(id) > 0) rows = await discovery.episodes(id);
      const resume = await progressRepository.resumeEpisodeForSeries(id);
      perfMark('episodes', startedAt, { episodes: rows.length }, 'detail');
      if (!active) return;
      setEpisodesFor({ id, rows, resumeId: resume?.id ?? null, status: 'ready', alternative: rows.length ? undefined : 'searching' });
      setSelectedSeason(rows[0]?.season_number ?? null);
      const target = resume?.id ?? rows[0]?.id;
      if (target) void discovery.episodeById(target).then((episode) => episode && prefetchXtreamMedia(episode.playlist_id, episode.stream_url)).catch(() => undefined);
      if (rows.length) return;
      const alternative = await versionWithEpisodes(id, language).catch(() => null);
      if (active) setEpisodesFor({ id, rows, resumeId: null, status: 'ready', alternative });
    };
    load().catch(() => { if (active) setEpisodesFor({ id, rows: [], resumeId: null, status: 'error' }); });
    return () => { active = false; };
  }, [id, kind, language, revision, episodesAttempt]);

  // Results of the previous title are never shown while the new ones load.
  const similar = similarFor && similarFor.id === identity?.canonicalId ? similarFor.items : [];
  const versions = versionsFor?.id === id ? versionsFor.items : [];
  // The summary in the app language: a copy opened in another one (or in none declared) borrows the plot
  // of a copy in the viewer's language, when there is one.
  const [localPlot, setLocalPlot] = useState<{ id: string; plot: string } | null>(null);
  const hasItem = item !== null;
  useEffect(() => {
    const copies = versionsFor?.id === id ? versionsFor.items : [];
    if (!hasItem || copies.find((version) => version.legacyId === id)?.language === language) return;
    const local = copies.find((version) => version.language === language && version.legacyId !== id);
    if (!local) return;
    let active = true;
    void (kind === 'movie' ? discovery.movieById(local.legacyId) : discovery.seriesById(local.legacyId))
      .then((copy) => { if (active && copy?.plot?.trim()) setLocalPlot({ id, plot: copy.plot }); }).catch(() => undefined);
    return () => { active = false; };
  }, [hasItem, id, kind, language, versionsFor]);
  const episodeState = episodesFor?.id === id ? episodesFor : null;
  const episodes = episodeState?.rows ?? [];
  const resumeEpisodeId = episodeState?.resumeId ?? null;
  const alternative = episodeState?.alternative;
  const episodesLoading = kind === 'series' && episodes.length === 0 && episodeState?.status !== 'ready' && episodeState?.status !== 'error';
  const labels = versionLabels(versions, language);
  const headerTitle = item?.name ?? (kind === 'series' ? tx('Série', 'Series') : tx('Film', 'Movie'));

  if (loading || item && item.id !== id) return <><Stack.Screen options={{ title: headerTitle }} /><Screen><View style={styles.loading}><ActivityIndicator color={colors.accentStrong} size="large" /></View></Screen></>;
  if (!item) return <><Stack.Screen options={{ title: headerTitle }} /><Screen><EmptyState detail={tx('Ce contenu n’est plus disponible dans la source.', 'This content is no longer available from the source.')} title={tx('Contenu introuvable', 'Content not found')} /></Screen></>;

  const favorite = item.isFavorite;
  const setFavorite = async () => {
    const value = !item.isFavorite;
    await discovery.setMediaFavorite(kind, item.id, value);
    setItem({ ...item, isFavorite: value });
    showToast(value ? tx('Ajouté à Mes favoris', 'Added to My favorites') : tx('Retiré de Mes favoris', 'Removed from My favorites'));
  };
  const targetEpisode = resumeEpisodeId ?? episodes[0]?.id;
  // A series whose source lists no episode has nothing to play: no button rather than a dead one.
  const canPlay = kind === 'movie' || Boolean(targetEpisode);
  const play = () => {
    if (kind === 'movie') router.push({ pathname: '/watch/movie/[id]', params: { id: item.id } });
    else if (targetEpisode) router.push({ pathname: '/watch/episode/[id]', params: { id: targetEpisode } });
  };
  const playLabel = kind === 'movie' ? (hasMovieProgress ? tx('Reprendre', 'Resume') : tx('Regarder', 'Watch')) : (resumeEpisodeId ? tx('Reprendre', 'Resume') : tx('Regarder l’épisode 1', 'Watch episode 1'));
  const poster = item.posterUrl ?? item.backdropUrl;
  const seasons = kind === 'series' ? [...new Set(episodes.map((episode) => episode.season_number))] : [];
  const visibleEpisodes = selectedSeason === null ? episodes : episodes.filter((episode) => episode.season_number === selectedSeason);
  // Without the tag, series name and numbers the provider writes in each name (`MU - Money Heist - S01E01`).
  const episodeNames = new Map(episodeTitles(visibleEpisodes, [item?.name, identity?.title], tx).map((title, index) => [visibleEpisodes[index]!.id, title]));
  const genres = localizedGenres(item.genre, language).join(', ');
  const counts = kind === 'series' && episodes.length > 0 ? [seasons.length > 1 ? tx(`${seasons.length} saisons`, `${seasons.length} seasons`) : null, tx(`${episodes.length} épisodes`, `${episodes.length} episodes`)].filter(Boolean).join(' · ') : null;
  const film = kind === 'movie' ? item as Movie : null;
  const metadata = [plausibleYear(item.releaseYear), runtimeLabel(film?.durationSeconds), genres, item.rating ? `★ ${item.rating.toFixed(1)}` : null, counts].filter(Boolean).map(String);
  // Who is in it and who made it: what a viewer checks before choosing a film.
  const credits = [film?.cast ? tx(`Avec ${film.cast}`, `Starring ${film.cast}`) : null, film?.director ? tx(`Réalisation : ${film.director}`, `Directed by ${film.director}`) : null].filter(Boolean).join('  ·  ');
  const gutter = compact ? 20 : spacing.xl;
  const posterWidth = Platform.isTV ? 220 : 200;

  const header = <View><View ref={anchor} />
    <View style={[styles.hero, compact && styles.heroCompact]}>
      {poster && <Image accessible={false} blurRadius={28} contentFit="cover" source={{ uri: poster }} style={[StyleSheet.absoluteFill, styles.backdrop]} />}
      <LinearGradient colors={gradients.veilLeft} end={{ x: 1, y: 0 }} locations={[0, 0.5, 1]} pointerEvents="none" start={{ x: 0, y: 0 }} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={gradients.veilBottom} pointerEvents="none" style={styles.veilBottom} />
      <View style={[styles.heroBody, { paddingHorizontal: gutter }]}>
        <View style={styles.heroCopy}>
          <Text style={styles.eyebrow}>{kind === 'movie' ? tx('Film', 'Movie') : tx('Série', 'Series')}</Text>
          <Text accessibilityRole="header" numberOfLines={2} style={[styles.title, compact && styles.titleCompact]}>{item.name}</Text>
          {metadata.length > 0 && <Text numberOfLines={1} style={styles.meta}>{metadata.join('  ·  ')}</Text>}
          <Text numberOfLines={compact ? 5 : 4} style={styles.plot}>{(localPlot?.id === id ? localPlot.plot : null) ?? item.plot ?? tx('La source ne fournit pas de résumé pour ce titre.', 'The source does not supply a summary for this title.')}</Text>
          {!!credits && <Text numberOfLines={2} style={styles.credits}>{credits}</Text>}
          {/* A phone: one primary action, My list and Sources beside it as round icons. */}
          {compact ? <View style={styles.actionsPhone}>
            {canPlay && <ActionButton autoFocus icon="play" label={playLabel} onPress={play} style={styles.playPhone} />}
            <RoundButton active={favorite} icon={favorite ? 'checkmark' : 'add'} label={favorite ? tx('Dans Ma liste', 'In My list') : tx('Ajouter à Ma liste', 'Add to My list')} onPress={() => void setFavorite()} testID="detail-my-list" />
            <RoundButton icon="options-outline" label={tx('Sources et classement', 'Sources and organization')} onPress={() => setOrganize(true)} testID="detail-organize" />
          </View> : <View style={[styles.actions, compact && styles.actionsCompact]}>
            {canPlay && <ActionButton autoFocus icon="play" label={playLabel} onPress={play} style={compact && styles.actionCompact} />}
            <ActionButton autoFocus={!canPlay} icon={favorite ? 'checkmark' : 'add'} label={favorite ? tx('Dans Ma liste', 'In My list') : tx('Ma liste', 'My list')} onPress={() => void setFavorite()} style={compact && styles.actionCompact} variant="secondary" />
            <ActionButton accessibilityLabel={tx('Sources et classement', 'Sources and organization')} icon="options-outline" label={compact ? tx('Sources et classement', 'Sources and organization') : ''} onPress={() => setOrganize(true)} style={compact && styles.actionCompact} variant="secondary" />
          </View>}
          {versions.length > 1 && <View style={styles.versions}>
            <Text style={styles.label}>{tx('Versions', 'Versions')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {versions.map((version, index) => <FilterChip active={version.legacyId === id} key={version.id} label={labels[index]!} onPress={() => { if (version.legacyId !== id) router.replace({ pathname: '/media/[kind]/[id]', params: { kind, id: version.legacyId } }); }} />)}
            </ScrollView>
          </View>}
        </View>
        {!compact && poster && <Image accessible={false} contentFit="cover" source={{ uri: poster }} style={[styles.poster, { width: posterWidth }]} />}
      </View>
    </View>
    {kind === 'series' && episodes.length > 0 && <View style={[styles.episodesHeader, { paddingHorizontal: gutter }]}>
      <Text style={styles.sectionTitle}>{tx('Épisodes', 'Episodes')}</Text>
      {seasons.length > 1 && <Segmented onChange={(key) => setSelectedSeason(Number(key))} options={seasons.map((season) => ({ key: String(season), label: seasonLabel(season, tx) }))} testID="detail-seasons" value={String(selectedSeason)} />}
    </View>}
  </View>;

  return <><Stack.Screen options={{ title: headerTitle }} /><Screen>
    <RevealProvider value={reveal}><FlatList removeClippedSubviews={!Platform.isTV} ref={list} data={kind === 'series' ? visibleEpisodes : []} contentContainerStyle={styles.container} ListHeaderComponent={header} keyExtractor={(episode) => episode.id} initialNumToRender={8} windowSize={5} maxToRenderPerBatch={8}
      ListFooterComponent={similar.length > 0 ? <View style={{ paddingHorizontal: gutter }}><ContentRail data={similar} keyExtractor={(media) => media.id} title={tx('Titres similaires', 'More like this')}
        renderItem={({ item: media }) => <MediaPoster focusKey={`similar:${media.id}`} imageUrl={media.posterUrl} meta={[plausibleYear(media.releaseYear), localizedGenres(media.genre, language, 1)[0]].filter(Boolean).join(' · ') || undefined} title={media.name} width={Platform.isTV ? 140 : 132} onPress={() => router.push({ pathname: '/media/[kind]/[id]', params: { kind, id: media.id } })} />} /></View> : null}
      ListEmptyComponent={kind !== 'series' ? null : episodesLoading
        ? <View accessibilityLabel={tx('Chargement des épisodes', 'Loading episodes')} style={[styles.episodesLoading, { paddingHorizontal: gutter }]}><ActivityIndicator color={colors.accentStrong} /><Text style={styles.episodeMeta}>{tx('Chargement des épisodes…', 'Loading episodes…')}</Text></View>
        : episodeState?.status === 'error'
          ? <View style={{ paddingHorizontal: gutter }}><EmptyState icon="cloud-offline-outline" title={tx('Épisodes non chargés', 'Episodes not loaded')} detail={tx('La source n’a pas répondu. Vérifiez la connexion, puis réessayez.', 'The source did not respond. Check the connection, then try again.')}
            action={<ActionButton icon="refresh" label={tx('Réessayer', 'Try again')} onPress={() => { setEpisodesFor({ id, rows: [], resumeId: null, status: 'loading' }); setEpisodesAttempt((value) => value + 1); }} variant="secondary" />} /></View>
          : <View style={{ paddingHorizontal: gutter }}>{alternative && alternative !== 'searching'
            ? <EmptyState title={tx('Aucun épisode dans cette version', 'No episodes in this version')} detail={tx(`La source ne liste aucun épisode pour cette version. La version ${alternative.label} en propose ${alternative.count}.`, `The source lists no episodes for this version. The ${alternative.label} version has ${alternative.count}.`)}
              action={<ActionButton autoFocus icon="swap-horizontal" label={tx(`Voir la version ${alternative.label}`, `See the ${alternative.label} version`)} onPress={() => router.replace({ pathname: '/media/[kind]/[id]', params: { kind, id: alternative.id } })} />} />
            : <EmptyState title={tx('Épisodes indisponibles', 'Episodes unavailable')} detail={alternative === 'searching' ? tx('La source ne liste aucun épisode pour cette version. Recherche d’une autre version…', 'The source lists no episodes for this version. Looking for another version…') : tx('La source n’a pas fourni de détail pour ces épisodes.', 'The source has not supplied details for these episodes.')} />}</View>}
      renderItem={({ item: episode }) => {
        const minutes = episode.duration_seconds ? Math.round(episode.duration_seconds / 60) : null;
        const resume = episode.id === resumeEpisodeId;
        const title = episodeNames.get(episode.id) ?? episode.name;
        return <FocusableCard accessibilityLabel={[episode.episode_number > 0 ? tx(`Épisode ${episode.episode_number}`, `Episode ${episode.episode_number}`) : null, title, resume ? tx('à reprendre', 'resume') : null].filter((part, index, parts) => part && parts.indexOf(part) === index).join(', ')} accessibilityRole="button"
          focusKey={`episode:${episode.id}`} onPress={() => router.push({ pathname: '/watch/episode/[id]', params: { id: episode.id } })} style={[styles.episode, { marginHorizontal: gutter }, resume && styles.episodeResume]}>
          <View style={styles.episodeNumber}><Text style={styles.episodeNumberText}>{episode.episode_number > 0 ? episode.episode_number : '—'}</Text></View>
          <View style={styles.episodeCopy}>
            <Text numberOfLines={1} style={styles.episodeTitle}>{title}</Text>
            <Text numberOfLines={1} style={styles.episodeMeta}>{[minutes ? `${minutes} min` : null, resume ? tx('À reprendre', 'Resume') : null].filter(Boolean).join(' · ') || '\u00a0'}</Text>
          </View>
          <Ionicons color={resume ? colors.accent : colors.textMuted} name="play-circle-outline" size={28} />
        </FocusableCard>;
      }} /></RevealProvider>
    {organize && <MediaOrganization kind={kind} id={id} onClose={() => setOrganize(false)} onChanged={() => setRevision((value) => value + 1)} />}
  </Screen></>;
}

const styles = StyleSheet.create({
  loading: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  container: { gap: spacing.sm, paddingBottom: 80 },
  hero: { minHeight: Platform.isTV ? 400 : 360, overflow: 'hidden' },
  heroCompact: { minHeight: 0 },
  backdrop: { opacity: 0.45 },
  veilBottom: { bottom: 0, height: 120, left: 0, position: 'absolute', right: 0 },
  heroBody: { alignItems: 'center', flexDirection: 'row', gap: spacing.xl, minHeight: Platform.isTV ? 400 : 360, paddingVertical: spacing.xl },
  heroCopy: { flex: 1, gap: spacing.md, maxWidth: 760, minWidth: 0 },
  eyebrow: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  title: { color: colors.text, fontSize: textScale.display, fontWeight: '700', letterSpacing: -0.5 },
  titleCompact: { fontSize: typography.mobile.display, lineHeight: 38 },
  meta: { color: colors.text, fontSize: textScale.label, fontWeight: '600' },
  plot: { color: colors.textMuted, fontSize: textScale.body, lineHeight: textScale.body * 1.45 },
  credits: { color: colors.textMuted, fontSize: textScale.label, lineHeight: textScale.label * 1.4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.xs },
  actionsCompact: { flexDirection: 'column' },
  actionCompact: { justifyContent: 'center', width: '100%' },
  actionsPhone: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  playPhone: { flex: 1, justifyContent: 'center' },
  versions: { gap: spacing.xs },
  label: { color: colors.textMuted, fontSize: textScale.meta, fontWeight: '600' },
  chips: { gap: spacing.sm, paddingRight: spacing.lg },
  poster: { aspectRatio: 2 / 3, borderRadius: radii.lg, flexShrink: 0 },
  episodesLoading: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.lg },
  episodesHeader: { gap: spacing.sm, marginBottom: spacing.sm, marginTop: spacing.md },
  sectionTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  episode: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, minHeight: Platform.isTV ? layout.tvTargetHeight + 16 : 64, paddingVertical: spacing.sm },
  episodeResume: { borderColor: colors.accentDeep },
  episodeNumber: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.md, height: 44, justifyContent: 'center', width: 52 },
  episodeNumberText: { color: colors.accentStrong, fontSize: textScale.label, fontVariant: ['tabular-nums'], fontWeight: '700' },
  episodeCopy: { flex: 1, gap: 2, minWidth: 0 },
  episodeTitle: { color: colors.text, fontSize: textScale.cardTitle, fontWeight: '600' },
  episodeMeta: { color: colors.textMuted, fontSize: textScale.meta },
});
