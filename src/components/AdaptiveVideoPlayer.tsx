import { Platform, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { engineOrder, playbackPreferenceKey, type PlaybackEngine } from '../services/playbackStrategy';
import { playbackRuntimePlatform } from '../services/runtimeDevice';
import { preferences } from '../storage/preferences';
import { colors, spacing, typography } from '../theme/tokens';
import { NativeTrackedVideoPlayer } from './NativeTrackedVideoPlayer';
import { TrackedVideoPlayer, type TrackedVideoPlayerProps } from './TrackedVideoPlayer';
import { translate } from '../i18n';
import { ActionButton } from './NexusUI';
import { CastStage } from './CastStage';
import { useCastSession } from '../platform/cast';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

const NATIVE_STARTUP_TIMEOUT_MS = 10_000;
const VLC_STARTUP_TIMEOUT_MS = 25_000;

export type AdaptiveVideoPlayerProps = TrackedVideoPlayerProps & {
  /** What a Chromecast shows while it plays the video: the poster and a line under the title. */
  castArtwork?: { posterUrl?: string | null; subtitle?: string };
};

/**
 * The video, here or on a Chromecast: while a Cast session runs, the TV plays it from where it stood
 * and this screen holds its remote; once the session ends, it carries on here from where the TV stopped.
 */
export function AdaptiveVideoPlayer({ castArtwork, ...props }: AdaptiveVideoPlayerProps) {
  const session = useCastSession();
  const { onProgress } = props;
  const position = useRef(props.resumeSeconds);
  const [handBack, setHandBack] = useState<{ at: number; count: number } | null>(null);
  const track = useCallback((seconds: number, duration?: number) => { position.current = seconds; onProgress?.(seconds, duration); }, [onProgress]);
  const leave = useCallback((seconds: number) => {
    position.current = seconds;
    setHandBack((current) => ({ at: seconds, count: (current?.count ?? 0) + 1 }));
  }, []);
  if (session) {
    return <CastStage
      media={{ uri: props.uri, title: props.name, subtitle: castArtwork?.subtitle, posterUrl: castArtwork?.posterUrl, live: false }}
      startSeconds={() => position.current}
      progress={props.remember === false ? null : { mediaId: props.mediaId, mediaKind: props.mediaKind }}
      onEnded={props.onEnded}
      onLeave={leave} />;
  }
  return <LocalVideoPlayer key={handBack?.count ?? 0} {...props} resumeSeconds={handBack?.at ?? props.resumeSeconds} onProgress={track} />;
}

function LocalVideoPlayer(props: TrackedVideoPlayerProps) {
  const { onFatalError, onFullscreenChange } = props;
  const kind = props.mediaKind === 'movie' ? 'movie' : 'episode';
  const runtimePlatform = playbackRuntimePlatform();
  const preferenceKey = useMemo(() => playbackPreferenceKey(props.uri, kind, runtimePlatform), [kind, props.uri, runtimePlatform]);
  const engines = useMemo(() => engineOrder(props.uri, kind, preferences.getPlaybackEngine(preferenceKey), runtimePlatform), [kind, preferenceKey, props.uri, runtimePlatform]);
  const [engineIndex, setEngineIndex] = useState(0);
  const [readyEngine, setReadyEngine] = useState<PlaybackEngine | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const latestPosition = useRef(props.resumeSeconds);
  const failedEngines = useRef(new Set<PlaybackEngine>());
  const [startPosition, setStartPosition] = useState(props.resumeSeconds);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const activeAttempt = useRef(0);
  const engine = engines[engineIndex] ?? engines[0]!;

  const fallback = useCallback(() => {
    // Native engines can emit the same failure more than once, including after
    // being unmounted. Only the currently failing engine may advance a session.
    if (activeAttempt.current !== attempt || failedEngines.current.has(engine)) return;
    failedEngines.current.add(engine);
    if (engineIndex + 1 >= engines.length) {
      setFailed(true); setNotice(null);
      onFullscreenChange?.(false);
      onFatalError?.(translate('Lecture indisponible pour ce flux.', 'Playback is unavailable for this stream.'));
      return;
    }
    setStartPosition(latestPosition.current);
    setNotice(translate('Optimisation du flux… changement de moteur.', 'Optimizing stream… switching playback engine.'));
    setReadyEngine(null);
    setEngineIndex(engineIndex + 1);
  }, [attempt, engine, engineIndex, engines.length, onFatalError, onFullscreenChange]);

  const retry = useCallback(() => {
    activeAttempt.current++;
    failedEngines.current.clear();
    setStartPosition(latestPosition.current);
    setFailed(false); setNotice(null); setReadyEngine(null); setEngineIndex(0);
    setAttempt(activeAttempt.current);
  }, []);

  const progress = useCallback((seconds: number, duration?: number) => {
    if (activeAttempt.current !== attempt || failedEngines.current.has(engine) || !Number.isFinite(seconds) || seconds < 0) return;
    latestPosition.current = seconds; props.onProgress?.(seconds, duration);
  }, [attempt, engine, props]);

  const ready = useCallback(() => {
    if (activeAttempt.current !== attempt || failedEngines.current.has(engine)) return;
    preferences.setPlaybackEngine(preferenceKey, engine);
    setReadyEngine(engine);
    setNotice(null);
    props.onReady?.();
  }, [attempt, engine, preferenceKey, props]);

  useEffect(() => {
    if (failed || readyEngine === engine) return;
    const timer = setTimeout(fallback, engine === 'vlc' ? VLC_STARTUP_TIMEOUT_MS : NATIVE_STARTUP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [attempt, engine, failed, fallback, readyEngine]);

  const shared = { ...props, resumeSeconds: startPosition, onProgress: progress, onFatalError: fallback, onReady: ready };
  return <View style={styles.container}>
    {notice && <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text>}
    {failed ? <View style={styles.failure} accessibilityRole="alert"><Text style={styles.failureTitle}>{translate('Lecture indisponible', 'Playback unavailable')}</Text><Text style={styles.failureDetail}>{translate('Aucun moteur n’a pu ouvrir ce flux. Vérifiez votre connexion ou réessayez. Votre position de reprise est conservée.', 'Neither engine could open this stream. Check your connection or try again. Your resume position is preserved.')}</Text><ActionButton label={translate('Réessayer', 'Try again')} onPress={retry} />{props.nextEpisode && <ActionButton label={translate('Épisode suivant', 'Next episode')} onPress={props.nextEpisode.onPress} variant="secondary" />}</View> : engine === 'native' ? <NativeTrackedVideoPlayer {...shared} key={`native:${props.mediaId}:${attempt}`} /> : <TrackedVideoPlayer {...shared} key={`vlc:${props.mediaId}:${attempt}`} />}
  </View>;
}

export function preferredEngineLabel(engine: PlaybackEngine) { return engine === 'native' ? translate('Natif', 'Native') : 'VLC'; }

const styles = StyleSheet.create({
  container: { flex: 1 },
  failure: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, gap: spacing.lg },
  failureTitle: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '800', textAlign: 'center' },
  failureDetail: { color: colors.textMuted, fontSize: textScale.body, lineHeight: 24, maxWidth: 600, textAlign: 'center' },
  notice: { color: colors.warning, fontSize: textScale.label, fontWeight: '800', paddingHorizontal: spacing.md, paddingTop: spacing.sm, textAlign: 'center' },
});
