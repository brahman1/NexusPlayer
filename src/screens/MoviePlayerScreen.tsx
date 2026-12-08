import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import { Text } from '../components/NexusText';
import { ActionButton } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { castHeaderRight } from '../components/CastHeaderButton';
import { AdaptiveVideoPlayer } from '../components/AdaptiveVideoPlayer';
import { DiscoveryRepository } from '../repositories/DiscoveryRepository';
import { WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { resolveXtreamMedia } from '../services/xtreamImportService';
import { PlaybackLaunchTrace } from '../services/playbackPerformance';
import { colors, spacing, typography } from '../theme/tokens';
import { useI18n } from '../i18n';
import { safeErrorMessage } from '../services/safeError';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { useCatalogPlaybackAccess } from '../hooks/useCatalogPlaybackAccess';
import { useCopyFailover } from '../hooks/useCopyFailover';
import { CopyNotice } from '../components/CopyNotice';
import { playbackPresence } from '../services/playbackPresence';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

const discovery = new DiscoveryRepository();
const progressRepository = new WatchProgressRepository();

export function MoviePlayerScreen() {
  const { tx } = useI18n();
  useEffect(() => playbackPresence.begin(), []);
  const { id } = useLocalSearchParams<{ id: string }>();
  const parentalBlocked=useCatalogPlaybackAccess('movie',id);
  const [media, setMedia] = useState<{ id: string; name: string; posterUrl: string | null; resumeSeconds: number; uri: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const launchTrace = useRef<PlaybackLaunchTrace | null>(null);
  // A copy that cannot play hands over to another copy of the movie, from where it stopped.
  const copies = useCopyFailover('movie', id);
  const { failover, track } = copies;
  useEffect(() => {
    let active = true;
    const trace = new PlaybackLaunchTrace('movie');
    launchTrace.current = trace;
    Promise.all([discovery.movieById(id), progressRepository.get(id, 'movie')])
      .then(async ([movie, progress]) => {
        if (!active) return;
        if (!movie) throw new Error(tx('Film introuvable.', 'Movie not found.'));
        if (!await aggregationRepository.canPlay('movie',id)) throw new Error(tx('Contenu protégé. Déverrouillez le contrôle parental dans les réglages.', 'Protected content. Unlock parental controls in Settings.'));
        trace.mark('media-ready');
        trace.setResumeRequested((progress?.positionSeconds ?? 0) >= 10);
        const uri = await resolveXtreamMedia(movie.playlistId, movie.streamUrl);
        if (!active) return;
        trace.mark('url-ready');
        setError(null);
        setMedia({ id: movie.id, name: movie.name, posterUrl: movie.posterUrl, resumeSeconds: progress?.positionSeconds ?? 0, uri });
      })
      .catch((caught) => { if (active) setError(safeErrorMessage(caught)); });
    return () => { active = false; if (launchTrace.current === trace) launchTrace.current = null; };
  }, [attempt, id, tx]);
  const onReady = useCallback(() => {
    const trace = launchTrace.current;
    trace?.mark('engine-ready');
    if (trace?.reportWhenReady()) launchTrace.current = null;
  }, []);
  const onProgress = useCallback((seconds: number) => {
    track(seconds);
    const trace = launchTrace.current;
    if (!trace) return;
    trace.mark('first-progress');
    if (trace.reportWhenReady()) launchTrace.current = null;
  }, [track]);
  const playing = copies.copy?.legacyId ?? media?.id;
  const onFatalError = useCallback(() => { if (playing && media) void failover(playing, media.resumeSeconds); }, [failover, media, playing]);
  if(parentalBlocked)return <Screen><Text style={styles.error}>{tx('Contenu protégé. Déverrouillez le contrôle parental dans les réglages.','Protected content. Unlock parental controls in Settings.')}</Text></Screen>;
  return <Screen fullscreen={fullscreen}>
    <Stack.Screen options={{ headerShown: !fullscreen && !Platform.isTV, title: media?.name ?? tx('Film', 'Movie'), headerRight: castHeaderRight }} />
    {media?.id === id ? <AdaptiveVideoPlayer key={`${media.id}:${copies.copy?.generation ?? 0}`} castArtwork={{ posterUrl: media.posterUrl }} mediaId={media.id} mediaKind="movie" name={media.name} onFatalError={onFatalError} onFullscreenChange={setFullscreen} onProgress={onProgress} onReady={onReady} resumeSeconds={copies.copy?.resumeSeconds ?? media.resumeSeconds} uri={copies.copy?.uri ?? media.uri} /> : error ? <View style={styles.failure}><Text style={styles.error}>{error}</Text><ActionButton label={tx('Réessayer', 'Try again')} onPress={() => { setError(null); setAttempt((value) => value + 1); }} /></View> : <ActivityIndicator color={colors.accentStrong} size="large" />}
    {copies.notice && <CopyNotice text={copies.notice} />}
  </Screen>;
}

const styles = StyleSheet.create({ failure: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg }, error: { color: colors.danger, fontSize: textScale.body, padding: spacing.xl, textAlign: 'center' } });
