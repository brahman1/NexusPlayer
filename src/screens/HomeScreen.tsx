import { type Href, useFocusEffect, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { FocusableCard } from '../components/FocusableCard';
import { watchMatch } from '../services/matchContext';
import { useScreenSize } from '../theme/screen';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';

import { HomeHero, type HomeFeature } from '../components/HomeHero';
import { LiveNowCard, slotTime } from '../components/LiveNowCard';
import { MatchCard } from '../components/MatchCard';
import { ChannelTile, MediaPoster } from '../components/MediaCards';
import { ActionButton, ContentRail, EmptyState, LoadingSkeleton, PageHeader, Panel, useConfirm } from '../components/NexusUI';
import { showToast } from '../components/Toast';
import { Text } from '../components/NexusText';
import { Screen } from '../components/Screen';
import { ProfileShortcut } from '../components/ProfileShortcut';
import { QuickAccess } from '../components/QuickAccess';
import { RoundButton } from '../components/ui';
import { HomeMediaCard } from '../components/MediaPending';
import { homeHints } from '../storage/homeHints';
import { WideCard } from '../components/Showcase';
import { RevealProvider, RevealRow, useFocusReveal } from '../hooks/useFocusReveal';
import { useViewingConnection } from '../hooks/useViewingConnection';
import { useI18n, localize, type AppLanguage } from '../i18n';
import { DiscoveryRepository } from '../repositories/DiscoveryRepository';
import { homeSnapshotKey, LiveCatalogRepository, staleLiveCatalog, type LiveCatalog } from '../repositories/LiveCatalogRepository';
import { homeSnapshot } from '../storage/homeSnapshot';
import { guideBetween, guideOnAir, type GuideSlot, type StationGuide } from '../repositories/LiveProgrammeRepository';
import { recommendationRepository } from '../repositories/RecommendationRepository';
import { SQLitePlaylistRepository } from '../repositories/SQLitePlaylistRepository';
import { type ContinueWatchingItem, WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { airingLabel } from '../services/airingTime';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
import { localizedCountryName } from '../services/channelPresentation';
import { contentThemeLabel, type ContentThemeId } from '../services/contentTaxonomy';
import { airedShare, featuredLiveTile, guideByStream, homeLiveRows, HOME_ROW_LIMIT, homeRowsShown, liveTileNamed, plausibleYear, type LiveTile } from '../services/homeFeed';
import { bestLiveVariant, type LiveStation } from '../services/liveCatalog';
import { perfMark, startupMark } from '../services/perfMarkers';
import { sagaTitle } from '../services/sagas';
import { localGreeting, rankLiveStations, routineStations, type ViewingPreferences } from '../services/personalization';
import { deadEventStations, sportEventStationsInSlices, tonightMatches, type SportEventStation, type SportMatch } from '../services/sportEvents';
import { catalogParental } from '../storage/catalogParental';
import { localizedGenres } from '../services/genreLabels';
import { experience } from '../storage/experience';
import { subscriptions } from '../storage/subscriptions';
import { useSubscriptionsVersion } from '../hooks/useSubscriptions';
import { describeSubscription, subscriptionNeedingAttention, type SubscriptionStatus } from '../services/subscriptionStatus';
import { preferences } from '../storage/preferences';
import { colors, layout, spacing, typography } from '../theme/tokens';
import type { Channel, Movie, Playlist, Series } from '../types/domain';

const discovery = new DiscoveryRepository();
const playlistsRepository = new SQLitePlaylistRepository();
const progressRepository = new WatchProgressRepository();
const textScale = Platform.isTV ? typography.tv : typography.mobile;
const EMPTY_GUIDE: ReadonlyMap<string, StationGuide> = new Map();
/** The catalog the home channels were last saved from: saved again only when it changes. */
let savedFrom: LiveCatalog | null = null;
const NO_STATIONS: ReadonlySet<string> = new Set();
const MATCH_HOURS = 12;
/** The provider's event channels of a catalog, read once (tens of thousands of names on a TV). */
const eventsByCatalog = new WeakMap<LiveStation[], SportEventStation[]>();

/** A saga card: the film it opens, the saga's name as titles write it, its films the viewer can play. */
type SagaCard = { movie: Movie; name: string; films: number };
type HomeRow = 'onNow' | 'channels' | 'resume' | 'matches' | 'sport' | 'mine' | 'fromHome' | 'moviesForYou' | 'seriesForYou' | 'because' | 'sagas' | 'moviesFeatured' | 'seriesFeatured';
/** Live first, then what was started, tonight's matches and the viewer's channels; then a movie row and a series row. */
const HOME_ROW_PRIORITY: readonly (HomeRow | readonly HomeRow[])[] = ['onNow', 'channels', 'resume', 'matches', 'mine', ['moviesForYou', 'moviesFeatured'], 'sport',
  ['seriesForYou', 'seriesFeatured'], 'because', 'sagas', 'fromHome', 'moviesFeatured', 'seriesFeatured'];

// The last ranking of each catalog: a return to the home with nothing changed keeps the same list, and
// with it the guide and the events read for it (tens of thousands of channels).
const rankings = new WeakMap<LiveStation[], { key: string; ranked: LiveStation[] }>();

/** The viewer's channels first, without those asked to be shown less often. */
function rankHome(stations: LiveStation[], choices: ViewingPreferences) {
  const history = experience.history();
  const less = new Set(experience.less());
  // The habits of this hour count: the same ranking holds until the hour or the viewings change.
  const key = JSON.stringify([choices, [...less], Object.entries(history).map(([id, signal]) => [id, signal.lastAt, signal.seconds]), new Date().getHours()]);
  const known = rankings.get(stations);
  if (known?.key === key) return known.ranked;
  const ranked = rankLiveStations(stations, choices, history, [...less]).filter((item) => !less.has(item.station.id)).map((item) => item.station);
  rankings.set(stations, { key, ranked });
  return ranked;
}

/**
 * Home, live first: the featured item at the top follows the card the remote is on; below it, what is
 * on air now (favorites, then the guide), titles to resume, sport, the user's channels and countries,
 * then films and series with those in the app language first.
 */
export function HomeScreen() {
  const { language, tx } = useI18n();
  useSubscriptionsVersion();
  const router = useRouter();
  const { compact } = useScreenSize();
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [fallbackChannels, setFallbackChannels] = useState<Channel[]>([]);
  const [featuredMovies, setFeaturedMovies] = useState<Movie[]>([]);
  const [featuredSeries, setFeaturedSeries] = useState<Series[]>([]);
  const [suggestedMovies, setSuggestedMovies] = useState<Movie[]>([]);
  const [suggestedSeries, setSuggestedSeries] = useState<Series[]>([]);
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingItem[]>([]);
  const [learnedSuggestions, setLearnedSuggestions] = useState(false);
  const [because, setBecause] = useState<{ title: string; kind: 'movie' | 'series'; items: (Movie | Series)[] } | null>(null);
  const [sagas, setSagas] = useState<SagaCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [choices, setChoices] = useState(experience.get);
  const connection = useViewingConnection(choices.dataMode);
  // At a cold start, the channels shown last time while the catalog is read (several seconds with
  // tens of thousands of channels on a TV); within a session, the catalog already in memory.
  const [stations, setStations] = useState<LiveStation[]>(() => {
    const inMemory = staleLiveCatalog();
    // Ranked at once: the catalog's own order puts German and Polish channels first for a second.
    if (inMemory) return rankHome(inMemory.stations, experience.get());
    const key = homeSnapshotKey();
    return key ? rankHome(homeSnapshot.read(key), choices) : [];
  });
  const [guide, setGuide] = useState(EMPTY_GUIDE);
  const [guideRead, setGuideRead] = useState(false);
  // The channel featured once the guide is read, kept by name until the user moves: the area does not
  // change three times while the rows, the films and the guide arrive.
  const [heroName, setHeroName] = useState<string | null>(null);
  const [matches, setMatches] = useState<SportMatch[]>([]);
  const [hiddenEvents, setHiddenEvents] = useState(NO_STATIONS);
  const [clock, setClock] = useState(() => Date.now());
  const { confirm, dialog } = useConfirm();
  const [focused, setFocused] = useState<HomeFeature | null>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // What the rows on screen were read for: a return to the home reads again only what changed since
  // (the titles took 5 to 7 s on a TV, read again after every film and every visit to another screen).
  const titlesRead = useRef<string | null>(null);
  const suggestionsRead = useRef<string | null>(null);
  const guideReadAt = useRef<{ stations: LiveStation[]; at: number } | null>(null);
  const matchSchedule = useRef<ReadonlyMap<string, readonly GuideSlot[]>>(new Map());
  const stationsShown = useRef(stations);
  useEffect(() => { stationsShown.current = stations; }, [stations]);
  const rowsList = useRef<ScrollView>(null);
  // No margin: the focused row's name comes right under the featured area, its cards whole below.
  const { anchor, reveal } = useFocusReveal(rowsList, 0);
  useEffect(() => subscribeCatalogInvalidation(() => setGeneration((value) => value + 1)), []);
  useEffect(() => () => { if (focusTimer.current) clearTimeout(focusTimer.current); }, []);
  useFocusEffect(useCallback(() => {
    let active = true;
    const nextChoices = experience.get(); setChoices(nextChoices);
    const repo = new LiveCatalogRepository();
    const rank = (catalog: LiveCatalog) => rankHome(catalog.stations, nextChoices);
    // After a synchronization the channels are read again: meanwhile, the last saved catalog.
    void repo.stale().then((catalog) => { if (active && catalog) setStations((current) => current.length ? current : rank(catalog)); });
    void repo.load(generation).then((catalog) => repo.activity(catalog)).then((catalog) => {
      if (!active) return;
      const ranked = rank(catalog);
      setStations(ranked);
      const key = homeSnapshotKey();
      if (key && catalog !== savedFrom) { savedFrom = catalog; homeSnapshot.save(key, ranked, nextChoices.countries); }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [generation]));
  // The guide is read again every minute: programmes end, the progress bars move, matches start.
  // Every match is offered, whatever its country: the viewer's languages only put theirs first.
  const matchLanguages = useMemo(() => [...new Set([...choices.liveLanguages, language])].join(','), [choices.liveLanguages, language]);
  useFocusEffect(useCallback(() => {
    let active = true;
    let events = eventsByCatalog.get(stations) ?? null;
    const sports = stations.filter((station) => station.theme === 'sports').slice(0, 120);
    const showEvents = () => {
      if (!active) return;
      const now = Date.now();
      if (events) { const found = events; setHiddenEvents((current) => { const dead = deadEventStations(found, now); return dead.size === current.size && [...dead].every((id) => current.has(id)) ? current : dead; }); }
      setMatches(tonightMatches(events ?? [], sports, matchSchedule.current, now, matchLanguages.split(','), 18, MATCH_HOURS));
    };
    const refresh = () => {
      const at = new Date();
      guideReadAt.current = { stations, at: at.getTime() };
      void guideOnAir(stations, at).then((found) => { if (active) { setGuide(guideByStream(found, stations)); setGuideRead(true); setClock(at.getTime()); } }).catch(() => undefined);
      void guideBetween(sports, at, new Date(at.getTime() + MATCH_HOURS * 3_600_000)).then((found) => { matchSchedule.current = found; showEvents(); }).catch(() => undefined);
    };
    // Read between frames after the rows are shown: the home answers the remote meanwhile.
    if (!events) void sportEventStationsInSlices(stations, Date.now(), () => active).then((found) => {
      if (!found) return;
      eventsByCatalog.set(stations, found); events = found; showEvents();
    }).catch(() => undefined);
    // Back on the home within the minute, the guide read last is still right: read again at the minute.
    const last = guideReadAt.current;
    const fresh = last?.stations === stations && Date.now() - last.at < 60_000;
    if (!fresh) refresh();
    let timer: ReturnType<typeof setInterval> | undefined;
    const first = setTimeout(() => { refresh(); timer = setInterval(refresh, 60_000); }, last && fresh ? 60_000 - (Date.now() - last.at) : 60_000);
    return () => { active = false; clearTimeout(first); if (timer) clearInterval(timer); };
  }, [stations, matchLanguages]));
  const [personalizeClosed, setPersonalizeClosed] = useState(homeHints.personalizeClosed);
  const hasPersonalization = preferences.getPreferredCountries().length + preferences.getPreferredLanguages().length + preferences.getPreferredThemes().length > 0;
  useFocusEffect(useCallback(() => {
    let active = true;
    const countries = preferences.getPreferredCountries();
    const languages = preferences.getPreferredLanguages();
    const themes = preferences.getPreferredThemes() as ContentThemeId[];
    // Local suggestions from what was watched or saved (and the declared themes); without any of it,
    // the declared countries and themes only.
    const learnFromHistory = experience.get().learnFromHistory;
    const day = new Date().toDateString();
    // The rows of titles are read again only when what they come from changed: the catalog or the
    // language for the latest titles; also the history, the favorites and the choices for the suggestions.
    void recommendationRepository.state().then((state) => {
      if (!active) return;
      const titles = JSON.stringify([generation, language, state.clock, catalogParental.allowed()]);
      const suggestions = JSON.stringify([titles, state, countries, languages, themes, learnFromHistory, day]);
      if (titlesRead.current !== titles) readTitles(titles);
      if (suggestionsRead.current !== suggestions) readSuggestions(suggestions);
    }).catch(() => undefined);
    const readSuggestions = (key: string) => void recommendationRepository.home({ themes, languages, learnFromHistory })
      .then(async ({ movies: movieIds, series: seriesIds, because: found }) => {
        const [films, shows, becauseItems] = await Promise.all([
          movieIds.length ? discovery.rankedMovies(movieIds) : discovery.recommendedMovies(themes, countries),
          seriesIds.length ? discovery.rankedSeries(seriesIds) : discovery.recommendedSeries(themes, countries),
          !found ? [] : found.kind === 'movie' ? discovery.rankedMovies(found.ids) : discovery.rankedSeries(found.ids),
        ]);
        if (!active) return;
        setSuggestedMovies(films); setSuggestedSeries(shows); setLearnedSuggestions(movieIds.length + seriesIds.length > 0);
        setBecause(found && becauseItems.length ? { title: found.title, kind: found.kind, items: becauseItems } : null);
        // Sagas after the suggestions: worked out once per catalog, behind the rows above.
        const sagasAt = Date.now();
        const picks = await recommendationRepository.sagas();
        const sagaFilms = await discovery.moviesByIdentity(picks.map((pick) => pick.id));
        perfMark('home-sagas', sagasAt, undefined, 'app');
        if (!active) return;
        setSagas(picks.flatMap((pick) => { const movie = sagaFilms.get(pick.id); return movie ? [{ movie, name: sagaTitle(movie.name, pick.name), films: pick.films }] : []; }));
        suggestionsRead.current = key;
      }).catch(() => undefined);
    // The screen shows as soon as the sources and titles to resume are read; films and series fill
    // their rows when ready (database reads run one after the other, behind the channel catalog).
    const startedAt = Date.now();
    // Until the channel catalog is built, the channels in the viewer's languages and countries.
    // The channels of the imported table stand in for the channel catalog until it is built: once it is
    // there, they are not read again (a read through every channel, tens of thousands).
    const standIn = stationsShown.current.length ? Promise.resolve(null)
      : discovery.channelsInProviderOrder(countries, languages).then((found) => found.length ? found : discovery.liveNow());
    Promise.all([playlistsRepository.list(), standIn, progressRepository.continueWatching()])
      .then(([sources, channels, unfinished]) => {
        perfMark('home-ready', startedAt, undefined, 'app');
        startupMark('home-usable');
        if (!active) return;
        setPlaylists(sources); if (channels) setFallbackChannels(channels); setContinueWatching(unfinished);
      })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    const readTitles = (key: string) => void Promise.all([discovery.featured('movie', language), discovery.featured('series', language)])
      .then(([films, shows]) => {
        perfMark('home-titles', startedAt, undefined, 'app');
        if (active) { setFeaturedMovies(films as Movie[]); setFeaturedSeries(shows as Series[]); titlesRead.current = key; }
      }).catch(() => undefined);
    return () => { active = false; };
  // The version represents saved external preferences read inside this callback.
  }, [generation, language]));

  const playStation = (station: LiveStation) => router.push({ pathname: '/player/[channelId]', params: { channelId: bestLiveVariant(station, choices.liveLanguages, connection.mode).id } });
  const play = (item: Channel) => router.push({ pathname: '/player/[channelId]', params: { channelId: item.id } });
  const resume = (item: ContinueWatchingItem) => router.push({ pathname: item.mediaKind === 'movie' ? '/watch/movie/[id]' : '/watch/episode/[id]', params: { id: item.mediaId } });
  const openMedia = (kind: 'movie' | 'series', id: string) => router.push({ pathname: '/media/[kind]/[id]', params: { kind, id } });
  const time = (value: string) => new Date(value).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });

  const liveFeature = ({ station, now, next }: LiveTile): HomeFeature => {
    const left = now ? Math.max(0, Math.round((Date.parse(now.endsAt) - clock) / 60_000)) : 0;
    return {
      key: `live:${station.id}`, live: true, logoUrl: station.logoUrl,
      eyebrow: [station.name, station.theme !== 'other' ? contentThemeLabel(station.theme, language) : null].filter(Boolean).join(' · '),
      title: now?.title ?? station.name,
      meta: now ? [slotTime(now, language), tx(`Reste ${left} min`, `${left} min left`)] : [tx('Programme non communiqué', 'No programme information')],
      progress: now ? airedShare(now, clock) : undefined,
      note: next ? tx(`À suivre : ${next.title} à ${time(next.startsAt)}`, `Up next: ${next.title} at ${time(next.startsAt)}`) : now?.description,
      primary: { label: tx('Regarder en direct', 'Watch live'), icon: 'play', onPress: () => playStation(station) },
      secondary: { label: tx('Guide TV', 'TV guide'), icon: 'calendar-outline', onPress: () => router.navigate('/(tabs)/guide') },
    };
  };
  const mediaFeature = (kind: 'movie' | 'series', item: Movie | Series, eyebrow: string): HomeFeature => ({
    key: `${kind}:${item.id}`, eyebrow, title: item.name, note: item.plot, imageUrl: item.posterUrl ?? item.backdropUrl,
    meta: [plausibleYear(item.releaseYear), localizedGenres(item.genre, language, 2).join(', '), item.rating ? `★ ${item.rating.toFixed(1)}` : null].filter((part): part is string | number => Boolean(part)).map(String),
    primary: kind === 'movie' ? { label: tx('Regarder', 'Watch'), icon: 'play', onPress: () => router.push({ pathname: '/watch/movie/[id]', params: { id: item.id } }) } : { label: tx('Voir les épisodes', 'See episodes'), icon: 'albums-outline', onPress: () => openMedia(kind, item.id) },
    secondary: kind === 'movie' ? { label: tx('Plus d’infos', 'More info'), icon: 'information-circle-outline', onPress: () => openMedia(kind, item.id) } : undefined,
  });
  const sagaFeature = (saga: SagaCard): HomeFeature => ({
    ...mediaFeature('movie', saga.movie, tx(`SAGA · ${saga.films} FILMS`, `SAGA · ${saga.films} MOVIES`)), title: saga.name,
    meta: [tx(`À voir : ${saga.movie.name}`, `Up next: ${saga.movie.name}`), plausibleYear(saga.movie.releaseYear)].filter((part): part is string | number => Boolean(part)).map(String),
  });
  const matchFeature = (match: SportMatch): HomeFeature => ({
    key: `match:${match.key}`, live: match.live, logoUrl: match.station.logoUrl,
    eyebrow: [tx('Match', 'Match'), match.detail].filter(Boolean).join(' · '), title: match.title,
    meta: [match.live ? tx('En direct', 'Live') : airingLabel(match.startsAt, match.endsAt, clock, language), match.station.name].filter((part, at) => at === 0 || part !== match.detail),
    progress: match.live && match.endsAt ? airedShare({ startsAt: new Date(match.startsAt).toISOString(), endsAt: new Date(match.endsAt).toISOString() }, clock) : undefined,
    primary: { label: tx('Regarder', 'Watch'), icon: 'play', onPress: () => playStation(match.station) },
  });
  const resumeFeature = (item: ContinueWatchingItem): HomeFeature => ({
    key: `resume:${item.mediaKind}:${item.mediaId}`, eyebrow: item.newEpisode ? tx('Nouvel épisode', 'New episode') : item.upNext ? tx('Épisode suivant', 'Next episode') : tx('Reprendre', 'Resume'),
    title: item.title, meta: item.subtitle ? [item.subtitle] : [], imageUrl: item.imageUrl,
    progress: !item.upNext && item.durationSeconds > 0 ? item.positionSeconds / item.durationSeconds : undefined,
    primary: { label: item.upNext ? tx('Regarder', 'Watch') : tx('Reprendre', 'Resume'), icon: 'play', onPress: () => resume(item) },
  });
  // The hero follows the focus after a short pause, so moving fast along a row does not load every artwork.
  const feature = (next: HomeFeature) => () => {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => setFocused(next), 140);
  };

  const hasStations = stations.length > 0;
  useEffect(() => { if (hasStations) startupMark('home-live'); }, [hasStations]);
  // Read again each minute with the guide, and after watching (the screen regains focus): the hour moves on.
  const routine = useMemo(() => routineStations(experience.history(), choices, clock), [choices, clock]);
  const rows = homeLiveRows(stations, guide, choices.countries, hiddenEvents, routine);
  const chosen = featuredLiveTile(rows, guideRead);
  if (!heroName && guideRead && chosen?.now) setHeroName(chosen.station.name);
  const featuredTile = (heroName ? liveTileNamed(rows, heroName) : null) ?? chosen;
  const firstWithArt = featuredMovies.find((item) => item.posterUrl || item.backdropUrl);
  const initial: HomeFeature | null = featuredTile ? liveFeature(featuredTile)
    : continueWatching[0] ? resumeFeature(continueWatching[0])
    : firstWithArt ? mediaFeature('movie', firstWithArt, tx('À l’affiche', 'Now showing'))
    : rows.onNow[0] ? liveFeature(rows.onNow[0]) : null;
  const hero = focused ?? initial;
  const showSuggestions = hasPersonalization || learnedSuggestions;
  // Eight rows at most: those with something in them, the most useful first.
  const rowSizes: Record<HomeRow, number> = { onNow: rows.onNow.length, channels: stations.length === 0 ? fallbackChannels.length : 0, resume: continueWatching.length,
    matches: matches.length, sport: rows.sport.length, mine: rows.mine.length, fromHome: rows.fromHome.length, moviesForYou: showSuggestions ? suggestedMovies.length : 0,
    seriesForYou: showSuggestions ? suggestedSeries.length : 0, because: because?.items.length ?? 0, sagas: sagas.length, moviesFeatured: featuredMovies.length, seriesFeatured: featuredSeries.length };
  // A phone keeps six rows in a stable order: beyond, the page only scrolls past what the tabs already open.
  const shownRows = homeRowsShown((Object.keys(rowSizes) as HomeRow[]).filter((key) => rowSizes[key] > 0), HOME_ROW_PRIORITY, compact ? 6 : HOME_ROW_LIMIT);
  const show = (key: HomeRow) => shownRows.has(key);
  const countryNames = choices.countries.slice(0, 2).map((code) => localizedCountryName(code, language));
  const cardWidth = compact ? 160 : Platform.isTV ? layout.tvCard.medium + 24 : 240;
  // On TV the featured item stays at the top while the rows scroll under it: it follows the focus, so
  // it has to stay in sight. Touch screens scroll it away with the rest.
  const pinned = Platform.isTV && !loading && playlists.length > 0 && hero !== null;
  // Under it, 260 of the screen's 540 points are left for a row's name and its cards: a poster with its title and year (258) never fit,
  // and its bottom stayed cut. The featured item already says the focused title, its year and rating:
  // posters go without a caption there, a little narrower, so a row comes in whole with its name.
  const captions = !pinned;
  const posterWidth = compact ? 132 : Platform.isTV ? (pinned ? 120 : 140) : 168;
  const gutter = compact ? 20 : spacing.xl;
  // A long press on a channel offers to see it less often: it leaves the home screen at once.
  const lessOften = (station: LiveStation) => confirm({
    title: tx(`Voir ${station.name} moins souvent ?`, `See ${station.name} less often?`),
    message: tx('Elle ne sera plus proposée sur l’accueil, et passera après les autres dans Direct. « Effacer l’apprentissage », dans Mon univers, la fait revenir.', 'It will no longer be suggested on Home, and comes after the others in Live. “Clear learning”, in My world, brings it back.'),
    confirmLabel: tx('Moins souvent', 'Less often'),
    onConfirm: () => {
      experience.lessOften(station.id);
      setStations((current) => current.filter((item) => item.id !== station.id));
      // The featured item showed it: back to the first one.
      setFocused(null);
      setHeroName(null);
      showToast(tx(`Compris : ${station.name} sera moins proposée`, `Got it: ${station.name} will be suggested less`));
    },
  });
  const liveRow = (items: LiveTile[], title: string, subtitle?: string | null) => items.length > 0 && <ContentRail data={items} keyExtractor={(item) => item.station.id} subtitle={subtitle}
    renderItem={({ item }) => <LiveNowCard now={clock} onFocus={feature(liveFeature(item))} onLongPress={() => lessOften(item.station)} onPress={() => playStation(item.station)} tile={item} width={cardWidth} />} title={title} />;
  const posterRow = (kind: 'movie' | 'series', items: (Movie | Series)[], title: string, eyebrow: string, badge?: string, subtitle?: string) => items.length > 0 && <ContentRail data={items} keyExtractor={(item) => item.id} subtitle={subtitle}
    renderItem={({ item }) => <MediaPoster badge={badge ?? localizedGenres(item.genre, language, 1)[0]} imageUrl={item.posterUrl} meta={[plausibleYear(item.releaseYear), item.rating ? `★ ${item.rating.toFixed(1)}` : null].filter(Boolean).join(' · ')}
      caption={captions} onFocus={feature(mediaFeature(kind, item, eyebrow))} onPress={() => openMedia(kind, item.id)} title={item.name} width={posterWidth} />} title={title} />;

  // An expired subscription, or one ending within a week, is said on the home screen: the viewer rarely knows the date.
  const ending = subscriptionNeedingAttention(playlists.filter((item) => item.sourceKind === 'xtream').flatMap((item) => {
    const status = subscriptions.get(item.id);
    return status ? [{ name: item.name, status }] : [];
  }));
  const endingNotice = ending ? subscriptionReminder(ending.name, ending.status, language) : null;
  return <Screen navigation>
    {dialog}
    {pinned && <HomeHero autoFocus feature={hero} inset={gutter} />}
    <RevealProvider value={pinned ? reveal : null}><ScrollView contentContainerStyle={[styles.container, { padding: gutter }, pinned && styles.pinnedRows]} ref={rowsList}>
    {/* Where the rows start, for the row taking the focus to come in whole (out of the flow: no gap). */}
    <View pointerEvents="none" ref={anchor} style={styles.anchor} />
    {loading ? <><PageHeader title={localGreeting(language)} action={<ProfileShortcut />} /><LoadingSkeleton rows={5} /></>
      : playlists.length === 0 ? <><PageHeader title={localGreeting(language)} subtitle={tx('Vos programmes. Vos langues. Votre moment.', 'Your shows. Your languages. Your moment.')} action={<ProfileShortcut />} />
        <EmptyState icon="add-circle-outline" title={tx('Ajoutez votre abonnement', 'Add your subscription')} detail={tx('Collez le lien ou le message reçu de votre fournisseur : vos chaînes sont prêtes en quelques secondes, les films et séries suivent.', 'Paste the link or message from your provider: your channels are ready in seconds, movies and series follow.')} action={<ActionButton autoFocus icon="add" label={tx('Ajouter mon abonnement', 'Add my subscription')} onPress={() => router.push('/add-playlist')} />} /></>
      : <>
        {compact && <View style={styles.topBar}><Text accessibilityRole="header" style={styles.greeting}>{localGreeting(language)}</Text><ProfileShortcut /></View>}
        {endingNotice && <Text accessibilityRole="alert" style={[styles.reminder, ending?.status.state !== 'active' && styles.reminderOver]}>{endingNotice}</Text>}
        {error && <Text accessibilityRole="alert" style={styles.notice}>{tx('Actualisation impossible. Vos données locales restent conservées.', 'Unable to refresh. Your local data is preserved.')}</Text>}
        {hero && !pinned && <HomeHero autoFocus bleed={compact ? 0 : gutter} feature={hero} />}
        {compact && <QuickAccess />}
        <HomeMediaCard />
        {show('onNow') && liveRow(rows.onNow, tx('En direct maintenant', 'On now'), rows.onNow.some((item) => item.routine) ? tx('Vos habitudes à cette heure d’abord', 'What you usually watch at this time first') : rows.onNow.some((item) => item.station.isFavorite) ? tx('Vos favoris d’abord', 'Your favorites first') : null)}
        {show('channels') && <ContentRail data={fallbackChannels} keyExtractor={(item) => item.id} renderItem={({ item, index }) => <ChannelTile autoFocus={Platform.isTV && index === 0} channel={item} onPress={() => play(item)} />} title={tx('Vos chaînes', 'Your channels')} />}
        {show('resume') && <ContentRail data={continueWatching} keyExtractor={(item) => `${item.mediaKind}:${item.mediaId}`} renderItem={({ item }) => <WideCard badge={item.newEpisode ? tx('Nouvel épisode', 'New episode') : item.upNext ? tx('Épisode suivant', 'Next episode') : null} imageUrl={item.imageUrl} onFocus={feature(resumeFeature(item))} onPress={() => resume(item)} progress={item.durationSeconds > 0 ? item.positionSeconds / item.durationSeconds : undefined} subtitle={item.upNext ? item.subtitle : `${item.subtitle ? `${item.subtitle} · ` : ''}${tx(`Reprendre à ${Math.floor(item.positionSeconds / 60)} min`, `Resume at ${Math.floor(item.positionSeconds / 60)} min`)}`} title={item.title} />} title={tx('Reprendre', 'Continue watching')} />}
        {/* Comes in whole like a row: else its button lands on the bottom edge, its text cut. */}
        {!hasPersonalization && !personalizeClosed && <RevealRow><Panel style={styles.welcomePanel}><View style={styles.welcomeCopy}><Text style={styles.welcomeTitle}>{tx('Créez votre univers en moins d’une minute', 'Build your world in under a minute')}</Text><Text style={styles.notice}>{tx('Choisissez vos sports, genres, langues et pays : l’accueil met en avant leurs chaînes et leurs programmes.', 'Choose your sports, genres, languages and countries: home puts their channels and programmes first.')}</Text></View><ActionButton icon="sparkles-outline" label={tx('Personnaliser', 'Personalize')} onPress={() => router.push('/(tabs)/content-preferences' as Href)} /><RoundButton icon="close" label={tx('Masquer cette carte', 'Hide this card')} onPress={() => { homeHints.closePersonalize(); setPersonalizeClosed(true); }} testID="home-personalize-close" /></Panel></RevealRow>}
        {show('matches') && <ContentRail data={matches} keyExtractor={(item) => item.key} subtitle={matches.some((item) => item.live) ? tx('En direct d’abord, puis les prochaines heures', 'Live first, then the next hours') : tx('Dans les prochaines heures', 'In the next hours')}
          footer={<FocusableCard accessibilityLabel={tx('Tous les matchs du jour', 'All today’s matches')} accessibilityRole="button" onPress={() => router.push('/matches' as Href)} style={[styles.allMatches, { width: Math.round(cardWidth * 0.6) }]} testID="home-all-matches"><Ionicons color={colors.text} name="football-outline" size={26} /><Text style={styles.allMatchesText}>{tx('Tous les matchs du jour', 'All today’s matches')}</Text></FocusableCard>}
          renderItem={({ item }) => <MatchCard match={item} now={clock} onFocus={feature(matchFeature(item))} onPress={() => { watchMatch(item); playStation(item.station); }} width={cardWidth} />} title={tx('Matchs en direct et ce soir', 'Live and upcoming matches')} />}
        {show('sport') && liveRow(rows.sport, tx('Sport en direct', 'Live sport'))}
        {show('mine') && liveRow(rows.mine, tx('Mes chaînes', 'My channels'))}
        {show('fromHome') && liveRow(rows.fromHome, countryNames.length ? tx(`Chaînes : ${countryNames.join(', ')}`, `Channels: ${countryNames.join(', ')}`) : tx('Chaînes de vos pays', 'Channels from your countries'))}
        {show('moviesForYou') && posterRow('movie', suggestedMovies, tx('Films pour vous', 'Movies for you'), tx('Film', 'Movie'))}
        {show('seriesForYou') && posterRow('series', suggestedSeries, tx('Séries pour vous', 'Series for you'), tx('Série', 'Series'))}
        {because && show('because') && posterRow(because.kind, because.items, tx(`Parce que vous avez regardé « ${because.title} »`, `Because you watched “${because.title}”`), tx('Dans la même veine', 'More like this'))}
        {/* The card and the featured area say the saga; the featured area also says the film it opens. */}
        {show('sagas') && <ContentRail data={sagas} keyExtractor={(item) => item.movie.id} subtitle={tx('Chaque saga reprend au premier film non vu', 'Each saga starts at the first film not seen yet')}
          renderItem={({ item }) => <MediaPoster badge={tx('Saga', 'Saga')} caption={captions} imageUrl={item.movie.posterUrl} meta={tx(`${item.films} films`, `${item.films} movies`)}
            onFocus={feature(sagaFeature(item))} onPress={() => openMedia('movie', item.movie.id)} title={item.name} width={posterWidth} />} title={tx('Sagas', 'Sagas')} />}
        {show('moviesFeatured') && posterRow('movie', featuredMovies, tx('Films à l’affiche', 'Movies now showing'), `${tx('Film', 'Movie')} · ${tx('À l’affiche', 'Now showing')}`)}
        {show('seriesFeatured') && posterRow('series', featuredSeries, tx('Séries à découvrir', 'Series to discover'), tx('Série', 'Series'))}
      </>}
  </ScrollView></RevealProvider></Screen>;
}

const styles = StyleSheet.create({
  allMatches: { alignItems: 'center', alignSelf: 'stretch', backgroundColor: colors.surface, gap: spacing.sm, justifyContent: 'center', padding: spacing.md },
  allMatchesText: { color: colors.text, fontSize: textScale.label, fontWeight: '600', textAlign: 'center' },
  container: { gap: spacing.xl, paddingBottom: 96 },
  // No room below the last row: Down there scrolled into it and hid the row's name and the top of its posters.
  pinnedRows: { paddingBottom: spacing.sm, paddingTop: spacing.sm },
  anchor: { height: 0, left: 0, position: 'absolute', top: 0, width: 0 },
  topBar: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, justifyContent: 'space-between' },
  greeting: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '700', letterSpacing: -0.4 },
  notice: { color: colors.textMuted, fontSize: textScale.body, lineHeight: 23, marginTop: spacing.sm },
  reminder: { color: colors.warning, fontSize: textScale.body, fontWeight: '600', lineHeight: 26 },
  reminderOver: { color: colors.danger },
  welcomePanel: { alignItems: 'center', backgroundColor: colors.surface, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, justifyContent: 'space-between' },
  welcomeCopy: { flex: 1, minWidth: 220 },
  welcomeTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
});

function subscriptionReminder(name: string, status: SubscriptionStatus, language: AppLanguage) {
  // The date alone: screens and trial belong to the source card.
  const text = describeSubscription({ ...status, maxConnections: null, trial: false }, language).text;
  const plan = `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
  return status.state === 'active'
    ? localize(language, `« ${name} » : ${plan}. Pensez à le renouveler auprès de votre fournisseur.`, `“${name}”: ${plan}. Remember to renew it with your provider.`)
    : localize(language, `« ${name} » : ${plan}. Renouvelez-le auprès de votre fournisseur pour continuer à regarder.`, `“${name}”: ${plan}. Renew it with your provider to keep watching.`);
}
