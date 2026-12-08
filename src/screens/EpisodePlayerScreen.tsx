import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../components/NexusText';
import { ActionButton, Panel } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { castHeaderRight } from '../components/CastHeaderButton';
import { AdaptiveVideoPlayer } from '../components/AdaptiveVideoPlayer';
import { DiscoveryRepository } from '../repositories/DiscoveryRepository';
import { WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { resolveXtreamMedia } from '../services/xtreamImportService';
import { PlaybackLaunchTrace } from '../services/playbackPerformance';
import { nextEpisodeCountdown } from '../services/playbackActivity';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { useI18n } from '../i18n';
import { episodeTitle } from '../services/episodeNames';
import { safeErrorMessage } from '../services/safeError';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { useCatalogPlaybackAccess } from '../hooks/useCatalogPlaybackAccess';
import { useCopyFailover } from '../hooks/useCopyFailover';
import { CopyNotice } from '../components/CopyNotice';
import { playbackPresence } from '../services/playbackPresence';

const textScale = Platform.isTV ? typography.tv : typography.mobile;
const discovery = new DiscoveryRepository();
const progressRepository = new WatchProgressRepository();

// `series`: the same series in every source, so the tracks chosen follow it from copy to copy.
type EpisodeMedia = { headerTitle: string; id: string; name: string; next: { id: string; name: string } | null; posterUrl: string | null; resumeSeconds: number; series: string; uri: string };

export function EpisodePlayerScreen() {
  const { tx } = useI18n();
  useEffect(() => playbackPresence.begin(), []);
  const { id } = useLocalSearchParams<{ id: string }>();
  const parentalBlocked=useCatalogPlaybackAccess('episode',id);
  const router = useRouter();
  const { width } = useWindowDimensions();
  const compact = !Platform.isTV && width < 600;
  const [media, setMedia] = useState<EpisodeMedia | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [finished, setFinished] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const launchTrace = useRef<PlaybackLaunchTrace | null>(null);
  // A copy that cannot play hands over to another copy of the episode, from where it stopped.
  const copies = useCopyFailover('episode', id);
  const { failover, track } = copies;

  useEffect(() => {
    let active = true;
    const trace = new PlaybackLaunchTrace('episode');
    launchTrace.current = trace;
    Promise.all([discovery.episodeById(id), discovery.nextEpisode(id), progressRepository.get(id, 'episode')])
      .then(async ([episode, next, progress]) => {
        if (!active) return;
        if (!episode) throw new Error(tx('Épisode introuvable.', 'Episode not found.'));
        if (!await aggregationRepository.canPlay('episode',id)) throw new Error(tx('Contenu protégé. Déverrouillez le contrôle parental dans les réglages.', 'Protected content. Unlock parental controls in Settings.'));
        trace.mark('media-ready');
        trace.setResumeRequested((progress?.positionSeconds ?? 0) >= 10);
        const uri = await resolveXtreamMedia(episode.playlist_id, episode.stream_url);
        if (!active) return;
        trace.mark('url-ready');
        setError(null);
        setCountdown(null);
        setFinished(false);
        setRemaining(null);
        setDismissed(false);
        // The series as its page names it (« La casa de papel »), the episode without the provider's tag,
        // series name and numbers (`MU - Money Heist - S01E01 - Episode 1` reads « Épisode 1 »).
        const names = [episode.series_name, episode.series_raw_name];
        const headerTitle = episode.season_number>=0 && episode.episode_number>0 ? `${episode.series_name} · S${episode.season_number} E${episode.episode_number}` : episode.series_name;
        const title = episodeTitle(episode.name, names, episode.episode_number, tx);
        // The player shows one line: the series and numbers, then the episode's own title when it has one.
        setMedia({ headerTitle, id: episode.id, posterUrl: episode.series_poster, name: title === tx(`Épisode ${episode.episode_number}`, `Episode ${episode.episode_number}`) ? headerTitle : `${headerTitle} · ${title}`, next: next ? { ...next, name: episodeTitle(next.name, names, 0, tx) } : null, resumeSeconds: progress?.positionSeconds ?? 0, series: episode.series_key, uri });
      })
      .catch((caught) => { if (active) setError(safeErrorMessage(caught)); });
    return () => { active = false; if (launchTrace.current === trace) launchTrace.current = null; };
  }, [attempt, id, tx]);
  const onReady = useCallback(() => {
    const trace = launchTrace.current;
    trace?.mark('engine-ready');
    if (trace?.reportWhenReady()) launchTrace.current = null;
  }, []);
  const hasNext = Boolean(media?.next);
  const onProgress = useCallback((seconds: number, duration?: number) => {
    track(seconds);
    if (hasNext) setRemaining(nextEpisodeCountdown(seconds, duration));
    const trace = launchTrace.current;
    if (!trace) return;
    trace.mark('first-progress');
    if (trace.reportWhenReady()) launchTrace.current = null;
  }, [hasNext, track]);
  const playing = copies.copy?.legacyId ?? media?.id;
  const onFatalError = useCallback(() => { if (playing && media) void failover(playing, media.resumeSeconds); }, [failover, media, playing]);

  useEffect(() => {
    if (countdown === null || media?.id !== id) return;
    if (countdown <= 0 && media?.next) {
      router.replace({ pathname: '/watch/episode/[id]', params: { id: media.next.id } });
      return;
    }
    const timer = setTimeout(() => setCountdown((value) => value === null ? null : value - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown, id, media?.id, media?.next, router]);

  // At the end: straight to the next episode when the countdown ran unopposed, otherwise a short
  // countdown (length unknown) or, if the user said no, the choice without a countdown.
  const onEnded = () => {
    setFinished(true);
    if (media?.next && !dismissed) setCountdown(remaining !== null ? 0 : 8);
  };
  const upcoming = !finished && !dismissed && remaining !== null && media?.id === id ? media.next : null;
  const playNext = () => media?.next && router.replace({ pathname: '/watch/episode/[id]', params: { id: media.next.id } });

  if(parentalBlocked)return <Screen><Text style={styles.error}>{tx('Contenu protégé. Déverrouillez le contrôle parental dans les réglages.','Protected content. Unlock parental controls in Settings.')}</Text></Screen>;
  return <Screen fullscreen={fullscreen}><View style={styles.screen}>
    <Stack.Screen options={{ headerShown: !fullscreen && !Platform.isTV, title: media?.headerTitle ?? tx('Épisode', 'Episode'), headerRight: castHeaderRight }} />
    {media?.id === id ? <AdaptiveVideoPlayer key={`${media.id}:${copies.copy?.generation ?? 0}`} castArtwork={{ posterUrl: media.posterUrl }} mediaId={media.id} mediaKind="episode" onFatalError={onFatalError} name={media.name} nextEpisode={media.next ? { name: media.next.name, onPress: playNext } : undefined} onEnded={onEnded} onFullscreenChange={setFullscreen} onProgress={onProgress} onReady={onReady} remoteSuppressed={Boolean(upcoming) || finished} resumeSeconds={copies.copy?.resumeSeconds ?? media.resumeSeconds} tracksFor={media.series} uri={copies.copy?.uri ?? media.uri} /> : error ? <View style={styles.failure}><Text style={styles.error}>{error}</Text><ActionButton label={tx('Réessayer', 'Try again')} onPress={() => { setError(null); setAttempt((value) => value + 1); }} /></View> : <ActivityIndicator color={colors.accentStrong} size="large" />}
    {upcoming && <View accessibilityLiveRegion="polite" style={[styles.upcoming, compact && styles.upcomingCompact]} testID="next-episode-card">
      <Text style={styles.upcomingEyebrow}>{tx(`Épisode suivant dans ${remaining} s`, `Next episode in ${remaining}s`)}</Text>
      <Text numberOfLines={2} style={styles.upcomingName}>{upcoming.name}</Text>
      <View style={styles.actions}><ActionButton autoFocus icon="play" label={tx('Lire maintenant', 'Play now')} onPress={playNext} /><ActionButton icon="close" label={tx('Annuler', 'Cancel')} onPress={() => setDismissed(true)} variant="secondary" /></View>
    </View>}
    {finished && media?.id === id && <Panel style={[styles.nextPanel, compact && styles.nextPanelCompact]}>{media.next ? <><Text style={styles.nextTitle}>{countdown === null ? tx('Épisode suivant', 'Next episode') : tx(`Épisode suivant dans ${countdown} s`, `Next episode in ${countdown}s`)}</Text><Text numberOfLines={2} style={styles.nextName}>{media.next.name}</Text><View style={styles.actions}><ActionButton autoFocus icon="play" label={tx('Lire maintenant', 'Play now')} onPress={playNext} /><ActionButton icon="close" label={tx('Annuler', 'Cancel')} onPress={() => { setCountdown(null); setFinished(false); }} variant="secondary" /></View></> : <Text style={styles.nextTitle}>{tx('Série terminée', 'Series completed')}</Text>}</Panel>}
    {copies.notice && <CopyNotice text={copies.notice} />}
  </View></Screen>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  failure: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  nextPanel: { alignSelf: 'center', bottom: spacing.xl, maxWidth: 680, position: 'absolute', width: '80%' },
  nextPanelCompact: { bottom: spacing.sm, padding: spacing.md, width: '94%' },
  nextTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  nextName: { color: colors.textMuted, fontSize: textScale.body, marginTop: spacing.xs },
  upcoming: { backgroundColor: 'rgba(11,13,18,0.94)', borderColor: colors.accent, borderRadius: radii.lg, borderWidth: 1, bottom: Platform.isTV ? 140 : 110, maxWidth: 460, padding: spacing.md, position: 'absolute', right: Platform.isTV ? spacing.xxl : spacing.md },
  upcomingCompact: { left: spacing.sm, maxWidth: undefined, right: spacing.sm },
  upcomingEyebrow: { color: colors.accent, fontSize: textScale.label, fontVariant: ['tabular-nums'], fontWeight: '700' },
  upcomingName: { color: colors.text, fontSize: textScale.cardTitle, fontWeight: '600', marginTop: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.md },
  error: { color: colors.danger, fontSize: textScale.body, padding: spacing.xl, textAlign: 'center' },
});
