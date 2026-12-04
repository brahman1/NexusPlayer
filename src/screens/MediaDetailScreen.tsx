import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { Text } from '../components/NexusText';
import { FocusableCard } from '../components/FocusableCard';
import { ActionButton, ContentRail, EmptyState, FilterChip, Panel } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { DiscoveryRepository } from '../repositories/DiscoveryRepository';
import { WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { prefetchXtreamMedia, syncXtreamMovieDetails, syncXtreamSeriesEpisodes } from '../services/xtreamImportService';
import { colors, gradients, radii, spacing } from '../theme/tokens';
import { useI18n } from '../i18n';
import type { Movie, Series } from '../types/domain';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { MediaOrganization } from '../components/MediaOrganization';
import { MediaPoster } from '../components/MediaCards';
import { recommendationRepository } from '../repositories/RecommendationRepository';

const discovery = new DiscoveryRepository();
const progressRepository = new WatchProgressRepository();
type EpisodeRow = Awaited<ReturnType<DiscoveryRepository['episodes']>>[number];

export function MediaDetailScreen() {
  const { tx,language } = useI18n();
  const { kind, id } = useLocalSearchParams<{ kind: 'movie' | 'series'; id: string }>();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const compact = !Platform.isTV && width < 600;
  const [item, setItem] = useState<Movie | Series | null>(null);
  const [episodes, setEpisodes] = useState<EpisodeRow[]>([]);
  const [resumeEpisodeId, setResumeEpisodeId] = useState<string | null>(null);
  const [hasMovieProgress, setHasMovieProgress] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedSeason, setSelectedSeason] = useState<number | null>(null);
  const [organize,setOrganize]=useState(false);
  const [revision,setRevision]=useState(0);
  const [identity,setIdentity]=useState<Awaited<ReturnType<typeof aggregationRepository.presentation>>>(null);
  const [similarFor,setSimilarFor]=useState<{id:string;items:(Movie|Series)[]}|null>(null);
  // "More like this": same franchise, then shared categories; computed locally, never blocks the screen.
  useEffect(()=>{
    let active=true;
    const canonicalId=identity?.canonicalId;
    if(canonicalId)void recommendationRepository.similar(canonicalId,18).then(ids=>kind==='movie'?discovery.rankedMovies(ids):discovery.rankedSeries(ids)).then(items=>{if(active)setSimilarFor({id:canonicalId,items});}).catch(()=>undefined);
    return()=>{active=false;};
  },[identity?.canonicalId,kind]);

  useEffect(() => {
    if (!id) return;
    let active=true;
    const load = async () => {
      const currentIdentity=await aggregationRepository.presentation(kind,id);
      if(!active)return;
      setIdentity(currentIdentity);setLoading(true);
      if (kind === 'movie') {
        const movie = await discovery.movieById(id);
        if(!active)return;
        setItem(movie);
        if (movie) void prefetchXtreamMedia(movie.playlistId, movie.streamUrl).catch(() => undefined);
        // Genre, plot and backdrop come from the provider on first opening; never blocks the screen.
        if (movie) void syncXtreamMovieDetails(id).then(async fetched => { if (!fetched || !active) return; const details = await discovery.movieById(id); if (active && details) setItem(details); }).catch(() => undefined);
        setHasMovieProgress(Boolean(await progressRepository.get(id, 'movie')));
        return;
      }
      const media = await discovery.seriesById(id);
      if(!active)return;
      setItem(media);
      let rows = await discovery.episodes(id);
      if (rows.length === 0) {
        await syncXtreamSeriesEpisodes(id);
        await aggregationRepository.ensure();
        rows = await discovery.episodes(id);
      }
      if(!active)return;
      setEpisodes(rows);
      setSelectedSeason(rows[0]?.season_number ?? null);
      const resume=await progressRepository.resumeEpisodeForSeries(id);
      if(!active)return;
      const target=resume?.id??rows[0]?.id??null;
      setResumeEpisodeId(resume?.id??null);
      if (target) {
        void discovery.episodeById(target).then((episode) => episode && prefetchXtreamMedia(episode.playlist_id, episode.stream_url)).catch(() => undefined);
      }
    };
    load().catch(() => undefined).finally(() => {if(active)setLoading(false);});
    // Optional enrichment never delays local details/playback and stays disabled without approved access.
    void aggregationRepository.enrich(kind,id,language==='fr'?'fr-FR':'en-US').then(async outcome=>{if(!active||outcome.status!=='verified')return;const value=kind==='movie'?await discovery.movieById(id):await discovery.seriesById(id);if(active&&value){setItem(value);setIdentity(await aggregationRepository.presentation(kind,id));}}).catch(()=>undefined);
    return ()=>{active=false;};
  }, [id, kind,language,revision]);

  // Results of the previous title are never shown while the new ones load.
  const similar = similarFor && similarFor.id === identity?.canonicalId ? similarFor.items : [];
  const headerTitle = item?.name ?? (kind === 'series' ? tx('Série', 'Series') : tx('Film', 'Movie'));

  if (loading||item&&item.id!==id) return <><Stack.Screen options={{ title: headerTitle }} /><Screen><ActivityIndicator color={colors.accentStrong} size="large" /></Screen></>;
  if (!item) return <><Stack.Screen options={{ title: headerTitle }} /><Screen><EmptyState detail={tx('Ce contenu n’est plus disponible dans la source.', 'This content is no longer available from the source.')} title={tx('Contenu introuvable', 'Content not found')} /></Screen></>;

  const favorite = item.isFavorite;
  const setFavorite = async () => {
    const value = !item.isFavorite;
    await discovery.setMediaFavorite(kind, item.id, value);
    setItem({ ...item, isFavorite: value });
  };
  const targetEpisode = resumeEpisodeId ?? episodes[0]?.id;
  const play = () => {
    if (kind === 'movie') router.push({ pathname: '/watch/movie/[id]', params: { id: item.id } });
    else if (targetEpisode) router.push({ pathname: '/watch/episode/[id]', params: { id: targetEpisode } });
  };
  const playLabel = kind === 'movie' ? (hasMovieProgress ? tx('Reprendre le film', 'Resume movie') : tx('Lire', 'Play')) : (resumeEpisodeId ? tx('Reprendre la série', 'Resume series') : tx('Lire le premier épisode', 'Play first episode'));
  const artwork = item.backdropUrl ?? item.posterUrl;
  const seasons = kind === 'series' ? [...new Set(episodes.map((episode) => episode.season_number))] : [];
  const visibleEpisodes = selectedSeason === null ? episodes : episodes.filter((episode) => episode.season_number === selectedSeason);
  const metadata = [item.releaseYear, item.genre, item.rating ? `★ ${item.rating.toFixed(1)}` : null].filter(Boolean);

  const header=<View style={{gap:spacing.lg}}>
    <View style={styles.actions}><ActionButton variant="secondary" icon="options-outline" label={tx('Sources et classement','Sources and organization')} onPress={()=>setOrganize(true)}/>{identity?.status==='unresolved'&&<Text style={styles.plot}>{tx('Identité non vérifiée · les informations de la source restent accessibles.','Unverified identity · source information remains accessible.')}</Text>}</View>
    <Panel style={[styles.hero, compact && styles.heroCompact]}>{artwork && <Image accessible={false} contentFit="cover" source={{ uri: artwork }} style={styles.heroArt} />}<LinearGradient colors={gradients.veilLeft} locations={[0, 0.45, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} pointerEvents="none" style={StyleSheet.absoluteFill} /><View style={[styles.heroCopy, compact && styles.heroCopyCompact]}><Text style={styles.eyebrow}>{kind === 'movie' ? tx('FILM', 'MOVIE') : tx('SÉRIE', 'SERIES')}</Text><Text numberOfLines={3} style={[styles.title, compact && styles.titleCompact]}>{item.name}</Text>{metadata.length > 0 && <View style={styles.metadata}>{metadata.map((value) => <Text key={String(value)} numberOfLines={1} style={styles.metaPill}>{value}</Text>)}</View>}<Text numberOfLines={compact ? 4 : 5} style={styles.plot}>{item.plot ?? tx('Aucune description disponible.', 'No description available.')}</Text><View style={[styles.actions, compact && styles.actionsCompact]}><ActionButton autoFocus disabled={kind === 'series' && !targetEpisode} icon="play" label={playLabel} onPress={play} style={compact && styles.actionCompact} /><ActionButton icon={favorite ? 'bookmark' : 'bookmark-outline'} label={favorite ? tx('Retirer de Ma liste', 'Remove from My list') : tx('Ajouter à Ma liste', 'Add to My list')} onPress={() => void setFavorite()} style={compact && styles.actionCompact} /></View></View></Panel>
    {kind==='series'&&episodes.length>0&&<View><Text style={styles.sectionTitle}>{tx('Épisodes','Episodes')}</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.seasons}>{seasons.map(season=><FilterChip active={season===selectedSeason} key={season} label={season<0?tx('Saison inconnue','Unknown season'):season===0?tx('Épisodes spéciaux','Specials'):tx(`Saison ${season}`,`Season ${season}`)} onPress={()=>setSelectedSeason(season)}/>)}</ScrollView></View>}
  </View>;
  return <><Stack.Screen options={{title:headerTitle}}/><Screen>
    <FlatList data={kind==='series'?visibleEpisodes:[]} contentContainerStyle={[styles.container,compact&&styles.containerCompact]} ListHeaderComponent={header} ListFooterComponent={similar.length>0?<ContentRail data={similar} keyExtractor={media=>media.id} renderItem={({item:media})=><MediaPoster imageUrl={media.posterUrl} meta={[media.releaseYear,media.genre].filter(Boolean).join(' · ')||undefined} title={media.name} onPress={()=>router.push({pathname:'/media/[kind]/[id]',params:{kind,id:media.id}})}/>} title={tx('Plus comme ça','More like this')}/>:null} keyExtractor={episode=>episode.id} initialNumToRender={8} windowSize={5} maxToRenderPerBatch={8}
      ListEmptyComponent={kind==='series'?<EmptyState title={tx('Épisodes indisponibles','Episodes unavailable')} detail={tx('La source n’a pas fourni de détail pour ces épisodes.','The source has not supplied details for these episodes.')}/>:null}
      renderItem={({item:episode})=><FocusableCard onPress={()=>router.push({pathname:'/watch/episode/[id]',params:{id:episode.id}})} style={styles.episode}><Text style={styles.episodeNumber}>{episode.episode_number>0?`E${episode.episode_number}`:'—'}</Text><Text style={styles.episodeTitle}>{episode.name}</Text>{episode.id===resumeEpisodeId&&<Text style={styles.resume}>{tx('À reprendre','Resume')}</Text>}</FocusableCard>}/>
    {organize&&<MediaOrganization kind={kind} id={id} onClose={()=>setOrganize(false)} onChanged={()=>setRevision(v=>v+1)}/>}
  </Screen></>;
}

const styles = StyleSheet.create({
  container: { gap: spacing.lg, padding: spacing.xl,paddingBottom:80 },
  containerCompact: { gap: spacing.md, padding: 20 },
  hero: { minHeight: Platform.isTV ? 400 : 330, overflow: 'hidden', padding: 0 },
  heroCompact: { minHeight: 430 },
  // Artwork across the whole header; the gradient keeps the text side readable.
  heroArt: { bottom: 0, height: '100%', left: 0, position: 'absolute', right: 0, top: 0, width: '100%' },
  heroCopy: { gap: spacing.md, justifyContent: 'center', maxWidth: 760, minHeight: Platform.isTV ? 400 : 330, padding: Platform.isTV ? spacing.xxl : spacing.lg, width: '72%' },
  heroCopyCompact: { justifyContent: 'flex-end', minHeight: 380, width: '100%' },
  eyebrow: { color: colors.accent, fontSize: 12, fontWeight: '900', letterSpacing: 2 },
  title: { color: colors.text, fontSize: Platform.isTV ? 44 : 32, fontWeight: '900', letterSpacing: -1.2 },
  titleCompact: { fontSize: 30, lineHeight: 35 },
  plot: { color: colors.textMuted, fontSize: 15, lineHeight: 22 },
  metadata: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  metaPill: { backgroundColor: 'rgba(11,13,18,0.78)', borderColor: colors.border, borderRadius: radii.pill, borderWidth: 1, color: colors.text, fontSize: 12, fontWeight: '800', maxWidth: 260, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  actionsCompact: { flexDirection: 'column' },
  actionCompact: { justifyContent: 'center', width: '100%' },
  episodes: { flex: 1, gap: spacing.md },
  sectionTitle: { color: colors.text, fontSize: Platform.isTV ? 28 : 22, fontWeight: '900', marginBottom: spacing.sm },
  seasons: { gap: spacing.sm, paddingBottom: spacing.md, paddingRight: spacing.xl },
  episode: { alignItems: 'center', flexDirection: 'row', gap: spacing.lg, marginBottom: spacing.sm },
  episodeNumber: { color: colors.accentStrong, flexShrink: 0, fontWeight: '900', width: 54 },
  episodeTitle: { color: colors.text, flex: 1, fontSize: 17, fontWeight: '700' },
  resume: { color: colors.accentStrong, fontSize: 13, fontWeight: '800' },
});
