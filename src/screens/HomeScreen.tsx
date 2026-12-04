import { type Href, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../components/NexusText';
import { ChannelTile, MediaPoster } from '../components/MediaCards';
import { ActionButton, ContentRail, EmptyState, LoadingSkeleton, PageHeader, Panel } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { DiscoveryRepository } from '../repositories/DiscoveryRepository';
import { SQLitePlaylistRepository } from '../repositories/SQLitePlaylistRepository';
import { ContinueWatchingItem, WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { colors, spacing } from '../theme/tokens';
import { useI18n } from '../i18n';
import type { Channel, Movie, Playlist, Series } from '../types/domain';
import { preferences } from '../storage/preferences';
import type { ContentThemeId } from '../services/contentTaxonomy';
import { LiveCatalogRepository, staleLiveCatalog } from '../repositories/LiveCatalogRepository';
import { bestLiveVariant, type LiveStation } from '../services/liveCatalog';
import { localGreeting, rankLiveStations } from '../services/personalization';
import { recommendationRepository } from '../repositories/RecommendationRepository';
import { HeroCarousel, WideCard, type HeroSlide } from '../components/Showcase';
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
  const openMedia = (kind: 'movie' | 'series', id: string) => router.push({ pathname: '/media/[kind]/[id]', params: { kind, id } });
  const mediaSlide = (kind: 'movie' | 'series', item: Movie | Series, eyebrow: string): HeroSlide => ({
    key: `${kind}:${item.id}`, eyebrow, title: item.name, description: item.plot, imageUrl: item.backdropUrl ?? item.posterUrl,
    meta: [item.releaseYear ? String(item.releaseYear) : null, kind === 'movie' ? tx('Film', 'Movie') : tx('Série', 'Series'), item.genre?.split(/[,/]/).slice(0, 2).map((part) => part.trim()).join(', '), item.rating ? `★ ${item.rating.toFixed(1)}` : null],
    primary: kind === 'movie' ? { label: tx('Regarder', 'Watch'), icon: 'play', onPress: () => router.push({ pathname: '/watch/movie/[id]', params: { id: item.id } }) } : { label: tx('Voir les épisodes', 'See episodes'), icon: 'albums-outline', onPress: () => openMedia(kind, item.id) },
    secondary: kind === 'movie' ? { label: tx('Plus d’infos', 'More info'), icon: 'information-circle-outline', onPress: () => openMedia(kind, item.id) } : undefined,
  });
  // The showcase: what is being watched, then a few suggestions with artwork, then new arrivals.
  const slides: HeroSlide[] = [];
  const resumeHero = continueWatching[0];
  if (resumeHero) slides.push({ key: `resume:${resumeHero.mediaId}`, eyebrow: resumeHero.upNext ? tx('ÉPISODE SUIVANT', 'NEXT EPISODE') : tx('CONTINUER À REGARDER', 'CONTINUE WATCHING'), title: resumeHero.title,
    description: resumeHero.subtitle ?? tx('Reprenez exactement là où vous vous êtes arrêté.', 'Pick up exactly where you left off.'), imageUrl: resumeHero.imageUrl,
    progress: resumeHero.durationSeconds > 0 ? resumeHero.positionSeconds / resumeHero.durationSeconds : undefined,
    primary: { label: resumeHero.upNext ? tx('Regarder', 'Watch') : tx('Reprendre', 'Resume'), icon: 'play', onPress: () => resume(resumeHero) } });
  const withArt = (item: Movie | Series) => Boolean(item.backdropUrl || item.posterUrl);
  const suggested = [...suggestedMovies.filter(withArt).slice(0, 3).map((item) => ['movie', item] as const), ...suggestedSeries.filter(withArt).slice(0, 2).map((item) => ['series', item] as const)];
  const showSuggestions = hasPersonalization || learnedSuggestions;
  for (const [kind, item] of showSuggestions ? suggested : []) slides.push(mediaSlide(kind, item, tx('POUR VOUS', 'FOR YOU')));
  if (slides.length < 3) for (const [kind, item] of [...movies.filter(withArt).slice(0, 2).map((item) => ['movie', item] as const), ...series.filter(withArt).slice(0, 2).map((item) => ['series', item] as const)]) slides.push(mediaSlide(kind, item, tx('NOUVEAU DANS VOS SOURCES', 'NEW IN YOUR SOURCES')));
  const heroChannel = recent[0] ?? live[0];
  if (!slides.length && heroChannel) slides.push({ key: `live:${heroChannel.id}`, eyebrow: tx('EN DIRECT', 'LIVE'), title: heroChannel.displayName, imageUrl: null,
    description: tx('Le direct, les films et les séries de vos sources dans une seule expérience.', 'Live TV, movies and series from your sources in one experience.'),
    primary: { label: tx('Regarder', 'Watch'), icon: 'play', onPress: () => play(heroChannel) } });
  const heroSlides = slides.slice(0, 6);
  return <Screen navigation><ScrollView contentContainerStyle={[styles.container, compact && styles.containerCompact]}>
    {!loading && playlists.length > 0 ? <View style={styles.topBar}><Text accessibilityRole="header" style={styles.greeting}>{localGreeting(language)}</Text><ActionButton icon="person-circle-outline" label={tx('Mon espace', 'My space')} onPress={() => router.push('/(tabs)/more')} variant="secondary" /></View> : <PageHeader eyebrow="NEXUSPLAYER" title={localGreeting(language)} subtitle={tx('Vos programmes. Vos langues. Votre moment.', 'Your shows. Your languages. Your moment.')} action={<ActionButton icon="person-circle-outline" label={tx('Mon espace', 'My space')} onPress={() => router.push('/(tabs)/more')} variant="secondary" />} />}
    {error && <Text accessibilityRole="alert" style={styles.heroDescription}>{tx('Actualisation impossible. Vos données locales restent conservées.', 'Unable to refresh. Your local data is preserved.')}</Text>}
    {loading ? <LoadingSkeleton rows={5} /> : playlists.length === 0 ? <EmptyState icon="add-circle-outline" title={tx('Ajoutez votre première source', 'Add your first source')} detail={tx('Importez une playlist M3U ou connectez un abonnement Xtream Codes que vous êtes autorisé à utiliser.', 'Import an M3U playlist or connect an Xtream Codes subscription you are authorized to use.')} action={<ActionButton autoFocus icon="add" label={tx('Ajouter une source', 'Add a source')} onPress={() => router.push('/add-playlist')} />} /> : <>
      <HeroCarousel autoFocus slides={heroSlides} />
      {!hasPersonalization && <Panel style={styles.welcomePanel}><View style={styles.welcomeCopy}><Text style={styles.welcomeTitle}>{tx('Créez votre univers en moins d’une minute', 'Build your world in under a minute')}</Text><Text style={styles.heroDescription}>{tx('Choisissez vos sports, genres, langues et régions pour retrouver immédiatement ce que vous aimez.', 'Choose your sports, genres, languages and regions to instantly find what you love.')}</Text></View><ActionButton icon="sparkles-outline" label={tx('Personnaliser', 'Personalize')} onPress={() => router.push('/(tabs)/content-preferences' as Href)} /></Panel>}
      {continueWatching.length > 0 && <ContentRail data={continueWatching} keyExtractor={(item) => `${item.mediaKind}:${item.mediaId}`} renderItem={({ item }) => <WideCard badge={item.upNext ? tx('Épisode suivant', 'Next episode') : null} imageUrl={item.imageUrl} onPress={() => resume(item)} progress={item.durationSeconds > 0 ? item.positionSeconds / item.durationSeconds : undefined} subtitle={item.upNext ? item.subtitle : `${item.subtitle ? `${item.subtitle} · ` : ''}${tx(`Reprendre à ${Math.floor(item.positionSeconds / 60)} min`, `Resume at ${Math.floor(item.positionSeconds / 60)} min`)}`} title={item.title} />} title={tx('Continuer à regarder', 'Continue watching')} />}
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

const styles = StyleSheet.create({ topBar: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, justifyContent: 'space-between' }, greeting: { color: colors.text, fontSize: Platform.isTV ? 30 : 24, fontWeight: '900', letterSpacing: -0.6 }, container: { gap: spacing.xl, padding: spacing.xl, paddingBottom: 96 }, containerCompact: { gap: spacing.lg, padding: 20, paddingBottom: 96 }, welcomePanel: { alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.accentDeep, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, justifyContent: 'space-between' }, welcomeCopy: { flex: 1, minWidth: 220 }, welcomeTitle: { color: colors.text, fontSize: 20, fontWeight: '900' }, heroDescription: { color: colors.textMuted, fontSize: 16, lineHeight: 23, marginBottom: spacing.lg, marginTop: spacing.sm } });
