import { type Href, useFocusEffect, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useState } from 'react';
import { Image, Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ChannelTile, MediaPoster } from '../components/MediaCards';
import { ActionButton, ContentRail, EmptyState, LoadingSkeleton, PageHeader, Panel } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { DiscoveryRepository } from '../repositories/DiscoveryRepository';
import { SQLitePlaylistRepository } from '../repositories/SQLitePlaylistRepository';
import { ContinueWatchingItem, WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { colors, gradients, spacing } from '../theme/tokens';
import { useI18n } from '../i18n';
import type { Channel, Movie, Playlist, Series } from '../types/domain';
import { preferences } from '../storage/preferences';
import type { ContentThemeId } from '../services/contentTaxonomy';
import { LiveCatalogRepository, staleLiveCatalog } from '../repositories/LiveCatalogRepository';
import { bestLiveVariant, type LiveStation } from '../services/liveCatalog';
import { localGreeting, rankLiveStations } from '../services/personalization';
import { recommendationRepository } from '../repositories/RecommendationRepository';
import { experience } from '../storage/experience';
import { LiveStationCard } from '../components/LiveCatalogUI';
import { LiveProgrammeRail } from '../components/LiveProgrammeRail';
import { LiveProgrammeRepository, type LiveProgrammeCard } from '../repositories/LiveProgrammeRepository';
import { useViewingConnection } from '../hooks/useViewingConnection';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';

const discovery = new DiscoveryRepository();
const playlistsRepository = new SQLitePlaylistRepository();
const progressRepository = new WatchProgressRepository();

export function HomeScreen() {
  const { language, tx } = useI18n();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const compact = !Platform.isTV && width < 600;
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [recent, setRecent] = useState<Channel[]>([]);
  const [favorites, setFavorites] = useState<Channel[]>([]);
  const [live, setLive] = useState<Channel[]>([]);
  const [forYou, setForYou] = useState<Channel[]>([]);
  const [movies, setMovies] = useState<Movie[]>([]);
  const [series, setSeries] = useState<Series[]>([]);
  const [suggestedMovies, setSuggestedMovies] = useState<Movie[]>([]);
  const [suggestedSeries, setSuggestedSeries] = useState<Series[]>([]);
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingItem[]>([]);
  const [learnedSuggestions, setLearnedSuggestions] = useState(false);
  const [because, setBecause] = useState<{ title: string; kind: 'movie' | 'series'; items: (Movie | Series)[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [choices, setChoices] = useState(experience.get);
  const connection = useViewingConnection(choices.dataMode);
  const [stations, setStations] = useState<LiveStation[]>(() => staleLiveCatalog()?.stations ?? []);
  const [programmes, setProgrammes] = useState<LiveProgrammeCard[]>([]);
  useEffect(() => subscribeCatalogInvalidation(() => setGeneration((value) => value + 1)), []);
  useFocusEffect(useCallback(() => {
    let active = true;
    const nextChoices = experience.get(); setChoices(nextChoices);
    const repo = new LiveCatalogRepository();
    void repo.load(generation).then((catalog) => repo.activity(catalog)).then((catalog) => {
      if (!active) return;
      const less = new Set(experience.less());
      const ranked = rankLiveStations(catalog.stations, nextChoices, experience.history(), [...less]).filter((item) => !less.has(item.station.id)).map((item) => item.station);
      setStations(ranked);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [generation]));
  useFocusEffect(useCallback(() => {
    let active = true;
    const refresh = () => void new LiveProgrammeRepository().now(stations).then((cards) => { if (active) setProgrammes(cards); }).catch(() => undefined);
    refresh(); const timer = setInterval(refresh, 60_000);
    return () => { active = false; clearInterval(timer); };
  }, [stations]));
  const hasPersonalization = preferences.getPreferredCountries().length + preferences.getPreferredLanguages().length + preferences.getPreferredThemes().length > 0;
  useFocusEffect(useCallback(() => {
    let active = true;
    const countries = preferences.getPreferredCountries();
    const languages = preferences.getPreferredLanguages();
    const themes = preferences.getPreferredThemes() as ContentThemeId[];
    const personalized = countries.length + languages.length + themes.length ? discovery.personalizedChannels(countries, languages, themes) : Promise.resolve([]);
    // Local suggestions from what was watched or saved (and the declared themes); without any of it,
    // the declared countries and themes only.
    const learnFromHistory = experience.get().learnFromHistory;
    void recommendationRepository.home({ themes, languages, learnFromHistory })
      .then(async ({ movies: movieIds, series: seriesIds, because: found }) => {
        const [films, shows, becauseItems] = await Promise.all([
          movieIds.length ? discovery.rankedMovies(movieIds) : discovery.recommendedMovies(themes, countries),
          seriesIds.length ? discovery.rankedSeries(seriesIds) : discovery.recommendedSeries(themes, countries),
          !found ? [] : found.kind === 'movie' ? discovery.rankedMovies(found.ids) : discovery.rankedSeries(found.ids),
        ]);
        if (!active) return;
        setSuggestedMovies(films); setSuggestedSeries(shows); setLearnedSuggestions(movieIds.length + seriesIds.length > 0);
        setBecause(found && becauseItems.length ? { title: found.title, kind: found.kind, items: becauseItems } : null);
      }).catch(() => undefined);
    Promise.all([playlistsRepository.list(), discovery.recentChannels(), discovery.favoriteChannels(12), discovery.liveNow(), personalized, progressRepository.continueWatching(), discovery.recentMovies(18), discovery.recentSeries(18)])
      .then(([sources, watched, saved, channels, personalizedChannels, unfinished, recentMovies, recentSeries]) => { if (active) { setPlaylists(sources); setRecent(watched); setFavorites(saved); setLive(channels); setForYou(personalizedChannels); setContinueWatching(unfinished); setMovies(recentMovies); setSeries(recentSeries); } })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  // The version represents saved external preferences read inside this callback.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generation]));
  const playStation = (station: LiveStation) => router.push({ pathname: '/player/[channelId]', params: { channelId: bestLiveVariant(station, choices.liveLanguages, connection.mode).id } });
  const play = (item: Channel) => router.push({ pathname: '/player/[channelId]', params: { channelId: item.id } });
  const resume = (item: ContinueWatchingItem) => router.push({ pathname: item.mediaKind === 'movie' ? '/watch/movie/[id]' : '/watch/episode/[id]', params: { id: item.mediaId } });
  const resumeHero = continueWatching[0];
  const featuredMovie = suggestedMovies[0] ?? movies.find((item) => item.backdropUrl || item.posterUrl) ?? movies[0];
  const featuredSeries = suggestedSeries[0] ?? series.find((item) => item.backdropUrl || item.posterUrl) ?? series[0];
  const heroMedia = featuredMovie ? { kind: 'movie' as const, item: featuredMovie } : featuredSeries ? { kind: 'series' as const, item: featuredSeries } : null;
  const heroChannel = recent[0] ?? live[0];
  const heroTitle = resumeHero?.title ?? heroMedia?.item.name ?? heroChannel?.displayName ?? tx('Votre univers est prêt', 'Your world is ready');
  const heroDescription = resumeHero ? tx('Continuez exactement là où vous vous êtes arrêté.', 'Continue exactly where you left off.') : heroMedia?.item.plot ?? tx('Le direct, les films et les séries de vos sources dans une seule expérience.', 'Live TV, movies and series from your sources in one experience.');
  const heroImage = resumeHero?.imageUrl ?? heroMedia?.item.backdropUrl ?? heroMedia?.item.posterUrl ?? null;
  const openHero = () => {
    if (resumeHero) return resume(resumeHero);
    if (heroMedia) return router.push({ pathname: '/media/[kind]/[id]', params: { kind: heroMedia.kind, id: heroMedia.item.id } });
    if (heroChannel) return play(heroChannel);
  };
  return <Screen navigation><ScrollView contentContainerStyle={[styles.container, compact && styles.containerCompact]}>
    <PageHeader eyebrow="NEXUSPLAYER" title={localGreeting(language)} subtitle={tx('Vos programmes. Vos langues. Votre moment.', 'Your shows. Your languages. Your moment.')} action={<ActionButton icon="person-circle-outline" label={tx('Mon espace', 'My space')} onPress={() => router.push('/(tabs)/more')} variant="secondary" />} />
    {error && <Text accessibilityRole="alert" style={styles.heroDescription}>{tx('Actualisation impossible. Vos données locales restent conservées.', 'Unable to refresh. Your local data is preserved.')}</Text>}
    {loading ? <LoadingSkeleton rows={5} /> : playlists.length === 0 ? <EmptyState icon="add-circle-outline" title={tx('Ajoutez votre première source', 'Add your first source')} detail={tx('Importez une playlist M3U ou connectez un abonnement Xtream Codes que vous êtes autorisé à utiliser.', 'Import an M3U playlist or connect an Xtream Codes subscription you are authorized to use.')} action={<ActionButton autoFocus icon="add" label={tx('Ajouter une source', 'Add a source')} onPress={() => router.push('/add-playlist')} />} /> : <>
      {!hasPersonalization && <Panel style={styles.welcomePanel}><View style={styles.welcomeCopy}><Text style={styles.welcomeTitle}>{tx('Créez votre univers en moins d’une minute', 'Build your world in under a minute')}</Text><Text style={styles.heroDescription}>{tx('Choisissez vos sports, genres, langues et régions pour retrouver immédiatement ce que vous aimez.', 'Choose your sports, genres, languages and regions to instantly find what you love.')}</Text></View><ActionButton icon="sparkles-outline" label={tx('Personnaliser', 'Personalize')} onPress={() => router.push('/(tabs)/content-preferences' as Href)} /></Panel>}
      <Panel style={[styles.hero, compact && styles.heroCompact]}>{heroImage && <Image accessible={false} resizeMode="cover" source={{ uri: heroImage }} style={styles.heroArt} />}<LinearGradient colors={gradients.catalogHero} end={{ x: 1, y: 0 }} locations={[0, 0.44, 0.76, 1]} pointerEvents="none" start={{ x: 0, y: 0 }} style={StyleSheet.absoluteFill} /><LinearGradient colors={gradients.heroGlow} end={{ x: 0, y: 1 }} pointerEvents="none" start={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} /><View style={[styles.heroText, compact && { width: '100%' }]}><Text style={styles.heroEyebrow}>{resumeHero ? tx('CONTINUER À REGARDER', 'CONTINUE WATCHING') : heroMedia ? tx('À DÉCOUVRIR', 'FEATURED FOR YOU') : tx('EN DIRECT MAINTENANT', 'LIVE NOW')}</Text><Text numberOfLines={2} style={[styles.heroTitle, compact && styles.heroTitleCompact]}>{heroTitle}</Text><Text numberOfLines={3} style={styles.heroDescription}>{heroDescription}</Text><ActionButton autoFocus icon="play" label={resumeHero ? tx('Reprendre', 'Resume') : tx('Regarder', 'Watch')} onPress={openHero} /></View></Panel>
      {continueWatching.length > 0 && <ContentRail data={continueWatching} keyExtractor={(item) => `${item.mediaKind}:${item.mediaId}`} renderItem={({ item }) => <MediaPoster imageUrl={item.imageUrl} meta={`${item.subtitle ? `${item.subtitle} · ` : ''}${item.upNext ? tx('Épisode suivant', 'Next episode') : tx(`Reprendre à ${Math.floor(item.positionSeconds / 60)} min`, `Resume at ${Math.floor(item.positionSeconds / 60)} min`)}`} onPress={() => resume(item)} progress={item.durationSeconds > 0 ? item.positionSeconds / item.durationSeconds : undefined} title={item.title} />} title={tx('Continuer à regarder', 'Continue watching')} />}
      <LiveProgrammeRail cards={programmes.slice(0, 18)} width={compact ? 250 : 310} onPlay={(card) => { const station = stations.find((item) => item.id === card.stationId); if (station) playStation(station); }} />
      {stations.length > 0 ? <ContentRail data={stations.slice(0, 18)} keyExtractor={(item) => item.id} renderItem={({ item }) => <LiveStationCard station={item} width={compact ? 170 : 240} onPress={() => playStation(item)} />} title={tx('Votre sélection TV', 'Your TV selection')} /> : <ContentRail data={forYou.length ? forYou : live} keyExtractor={(item) => item.id} renderItem={({ item }) => <ChannelTile channel={item} onPress={() => play(item)} />} title={tx('Vos chaînes', 'Your channels')} />}
      {(hasPersonalization || learnedSuggestions) && suggestedMovies.length > 0 && <ContentRail data={suggestedMovies} keyExtractor={(item) => item.id} renderItem={({ item }) => <MediaPoster imageUrl={item.posterUrl} meta={item.genre ?? undefined} title={item.name} onPress={() => router.push({ pathname: '/media/[kind]/[id]', params: { kind: 'movie', id: item.id } })} />} title={tx('Films pour vous', 'Movies for you')} />}
      {(hasPersonalization || learnedSuggestions) && suggestedSeries.length > 0 && <ContentRail data={suggestedSeries} keyExtractor={(item) => item.id} renderItem={({ item }) => <MediaPoster imageUrl={item.posterUrl} meta={item.genre ?? undefined} title={item.name} onPress={() => router.push({ pathname: '/media/[kind]/[id]', params: { kind: 'series', id: item.id } })} />} title={tx('Séries pour vous', 'Series for you')} />}
      {because && <ContentRail data={because.items} keyExtractor={(item) => item.id} renderItem={({ item }) => <MediaPoster imageUrl={item.posterUrl} meta={item.genre ?? undefined} title={item.name} onPress={() => router.push({ pathname: '/media/[kind]/[id]', params: { kind: because.kind, id: item.id } })} />} title={tx(`Parce que vous avez regardé « ${because.title} »`, `Because you watched “${because.title}”`)} />}
      {movies.length > 0 && <ContentRail data={movies} keyExtractor={(item) => item.id} renderItem={({ item }) => <MediaPoster badge={item.genre?.split(/[,/]/)[0]?.trim()} imageUrl={item.posterUrl} meta={[item.releaseYear, item.rating ? `★ ${item.rating.toFixed(1)}` : null].filter(Boolean).join(' · ')} onPress={() => router.push({ pathname: '/media/[kind]/[id]', params: { kind: 'movie', id: item.id } })} title={item.name} />} title={tx('Films ajoutés récemment', 'Recently added movies')} />}
      {series.length > 0 && <ContentRail data={series} keyExtractor={(item) => item.id} renderItem={({ item }) => <MediaPoster badge={item.genre?.split(/[,/]/)[0]?.trim()} imageUrl={item.posterUrl} meta={[item.releaseYear, item.rating ? `★ ${item.rating.toFixed(1)}` : null].filter(Boolean).join(' · ')} onPress={() => router.push({ pathname: '/media/[kind]/[id]', params: { kind: 'series', id: item.id } })} title={item.name} />} title={tx('Séries ajoutées récemment', 'Recently added series')} />}
      {recent.length > 0 && <ContentRail data={recent} keyExtractor={(item) => item.id} renderItem={({ item }) => <ChannelTile channel={item} onPress={() => play(item)} />} title={tx('Chaînes récentes', 'Recent channels')} />}
      {favorites.length > 0 && <ContentRail data={favorites} keyExtractor={(item) => item.id} renderItem={({ item }) => <ChannelTile channel={item} onPress={() => play(item)} />} title={tx('Favoris', 'Favorites')} />}
    </>}
  </ScrollView></Screen>;
}

const styles = StyleSheet.create({ container: { gap: spacing.xl, padding: spacing.xl, paddingBottom: 96 }, containerCompact: { gap: spacing.lg, padding: 20, paddingBottom: 96 }, headerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }, headerActionsCompact: { flexDirection: 'column' }, headerButton: { justifyContent: 'center', width: '100%' }, welcomePanel: { alignItems: 'center', backgroundColor: 'rgba(18,59,50,0.72)', borderColor: colors.emeraldDeep, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, justifyContent: 'space-between' }, welcomeCopy: { flex: 1, minWidth: 220 }, welcomeTitle: { color: colors.text, fontSize: 20, fontWeight: '900' }, hero: { backgroundColor: colors.surfaceRaised, borderColor: colors.emeraldDeep, minHeight: 310, overflow: 'hidden' }, heroCompact: { minHeight: 270, padding: spacing.md }, heroArt: { bottom: 0, height: '100%', position: 'absolute', right: 0, top: 0, width: '68%' }, heroText: { justifyContent: 'center', maxWidth: 720, minHeight: 250, width: '72%' }, heroEyebrow: { color: colors.emeraldStrong, fontSize: 13, fontWeight: '900', letterSpacing: 2 }, heroTitle: { color: colors.text, fontSize: 42, fontWeight: '900', letterSpacing: -1.5, marginTop: spacing.sm }, heroTitleCompact: { fontSize: 30, lineHeight: 36 }, heroDescription: { color: colors.textMuted, fontSize: 16, lineHeight: 23, marginBottom: spacing.lg, marginTop: spacing.sm } });
