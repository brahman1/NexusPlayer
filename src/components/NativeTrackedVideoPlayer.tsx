import { useEvent, useEventListener } from 'expo';
import { useVideoPlayer, VideoView, type AudioTrack, type SubtitleTrack, type VideoSource } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';

import { WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { describePlaybackError } from '../services/playbackError';
import { mediaExtension } from '../services/playbackStrategy';
import { colors, overlays, spacing, typography, radii } from '../theme/tokens';
import type { TrackedVideoPlayerProps } from './TrackedVideoPlayer';
import { useI18n } from '../i18n';
import { experience } from '../storage/experience';
import { preferredTrack, rememberedTrack, trackChoice, trackListing } from '../services/trackPreferences';
import { preferences } from '../storage/preferences';
import { setNativeAudio, setNativeSubtitle } from '../services/nativeTrackSelection';
import { VodRemoteChrome, type VodTrackOption } from './VodRemoteChrome';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

const savedProgress = new WatchProgressRepository();
const forgetfulProgress = { save: async () => undefined, finish: async () => undefined };

function sourceFor(uri: string): VideoSource {
  const extension = mediaExtension(uri);
  return extension === 'm3u8' ? { uri, contentType: 'hls' } : { uri, contentType: 'progressive' };
}

/** Tells a track set by the app from one the viewer picks in the bar or the system controls. */
const trackKey = (track: { language?: string | null; label?: string | null } | null) => track ? `${track.language ?? ''}|${track.label ?? ''}` : 'off';

export function NativeTrackedVideoPlayer({ mediaId, mediaKind, name, nextEpisode, onEnded, onFatalError, onFullscreenChange, onReady, onProgress, remember, remoteSuppressed, resumeSeconds, tracksFor, uri }: TrackedVideoPlayerProps) {
  const progressRepository = remember === false ? forgetfulProgress : savedProgress;
  const { language, tx } = useI18n();
  const lastSaved = useRef(resumeSeconds);
  const latestPosition = useRef(resumeSeconds);
  const latestDuration = useRef(0);
  const completed = useRef(false);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [detailsHeight, setDetailsHeight] = useState(56);
  const writes = useRef(Promise.resolve());
  const tracksSet = useRef<{ loaded: boolean; audio?: string; subtitle?: string }>({ loaded: false });
  // On a TV the app's own bar replaces the system controls, which the remote never reached.
  const [clock, setClock] = useState({ position: resumeSeconds, duration: 0 });
  const [paused, setPaused] = useState(false);
  const pausedByViewer = useRef(false);
  // The tracks of the stream and the ones playing, for the bar's Audio and Sous-titres lists.
  const [tracks, setTracks] = useState<{ audio: AudioTrack[]; subtitle: SubtitleTrack[]; audioKey: string; subtitleKey: string }>({ audio: [], subtitle: [], audioKey: 'off', subtitleKey: 'off' });
  const source = useMemo(() => sourceFor(uri), [uri]);
  const player = useVideoPlayer(source, (instance) => {
    instance.timeUpdateEventInterval = 1;
    instance.seekTolerance = { toleranceBefore: 5, toleranceAfter: 5 };
    instance.bufferOptions = { maxBufferBytes: 0, minBufferForPlayback: 1.25, preferredForwardBufferDuration: 3 };
    if (resumeSeconds >= 10) instance.currentTime = resumeSeconds;
    instance.play();
  });
  const { status, error } = useEvent(player, 'statusChange', { status: player.status, error: undefined });
  const problem = status === 'error' ? describePlaybackError(error?.message ?? tx('Erreur du lecteur natif.', 'Native player error.')) : null;

  const save = useCallback((force = false) => {
    if (completed.current || latestDuration.current <= 0) return;
    if (!force && Math.abs(latestPosition.current - lastSaved.current) < 5) return;
    lastSaved.current = latestPosition.current;
    const position = latestPosition.current;
    const duration = latestDuration.current;
    writes.current = writes.current.then(() => progressRepository.save(mediaId, mediaKind, position, duration)).catch(() => undefined);
  }, [mediaId, mediaKind, progressRepository]);

  useEventListener(player, 'sourceLoad', ({ duration, availableAudioTracks, availableSubtitleTracks }) => {
    latestDuration.current = duration;
    if (Platform.isTV) setClock((current) => ({ ...current, duration }));
    const choices = experience.get();
    // What was chosen in this series first, then the viewer's languages.
    const series = tracksFor ? experience.seriesTracks(tracksFor) : null;
    const audio = rememberedTrack(availableAudioTracks, series?.audio) ?? preferredTrack(availableAudioTracks, choices.audioLanguages);
    const subtitle = series?.subtitle === 'off' || (!series?.subtitle && choices.subtitleLanguage === 'off') ? null : rememberedTrack(availableSubtitleTracks, series?.subtitle) ?? preferredTrack(availableSubtitleTracks, [choices.subtitleLanguage]) ?? null;
    if (audio) { tracksSet.current.audio = trackKey(audio); setNativeAudio(player, audio); }
    tracksSet.current.subtitle = trackKey(subtitle);
    setNativeSubtitle(player, subtitle);
    tracksSet.current.loaded = true;
    if (Platform.isTV) setTracks({ audio: availableAudioTracks, subtitle: availableSubtitleTracks, audioKey: trackKey(audio ?? player.audioTrack ?? null), subtitleKey: trackKey(subtitle) });
  });
  // A track picked in the bar or the system controls is kept for the next episodes of the series.
  useEventListener(player, 'audioTrackChange', ({ audioTrack }) => {
    if (Platform.isTV && audioTrack) setTracks((current) => ({ ...current, audioKey: trackKey(audioTrack) }));
    if (!tracksFor || !tracksSet.current.loaded || !audioTrack || trackKey(audioTrack) === tracksSet.current.audio) return;
    tracksSet.current.audio = trackKey(audioTrack);
    experience.rememberSeriesTrack(tracksFor, 'audio', trackChoice(audioTrack));
  });
  useEventListener(player, 'subtitleTrackChange', ({ subtitleTrack }) => {
    if (Platform.isTV) setTracks((current) => ({ ...current, subtitleKey: trackKey(subtitleTrack) }));
    if (!tracksFor || !tracksSet.current.loaded || trackKey(subtitleTrack) === tracksSet.current.subtitle) return;
    tracksSet.current.subtitle = trackKey(subtitleTrack);
    experience.rememberSeriesTrack(tracksFor, 'subtitle', subtitleTrack ? trackChoice(subtitleTrack) : 'off');
  });
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    if (resumeSeconds >= 10 && latestPosition.current === resumeSeconds && currentTime < 1) return;
    latestPosition.current = currentTime; onProgress?.(currentTime, latestDuration.current || undefined); save();
    if (Platform.isTV) setClock({ position: currentTime, duration: latestDuration.current });
  });
  useEventListener(player, 'playToEnd', () => {
    if (completed.current) return;
    completed.current = true;
    // Finish after pending saves so a late write cannot resurrect a completed
    // episode in Continue watching. A storage error must not stop auto-next.
    writes.current = writes.current.then(() => progressRepository.finish(mediaId, mediaKind, latestDuration.current)).catch(() => undefined);
    void writes.current.then(() => onEnded?.()).catch(() => undefined);
  });

  useEffect(() => {
    if (status === 'error') onFatalError?.(error?.message ?? tx('Erreur du lecteur natif.', 'Native player error.'));
  }, [error?.message, onFatalError, status, tx]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') save(true); });
    return () => { subscription.remove(); save(true); };
  }, [save]);

  // A TV shows the film full screen, like the live: no frame, no title below.
  useEffect(() => { if (Platform.isTV) onFullscreenChange?.(true); }, [onFullscreenChange]);
  const togglePause = useCallback(() => {
    pausedByViewer.current = !pausedByViewer.current;
    if (pausedByViewer.current) player.pause(); else player.play();
    setPaused(pausedByViewer.current);
  }, [player]);
  const seek = useCallback((seconds: number) => {
    const length = latestDuration.current;
    const target = Math.max(0, length > 0 ? Math.min(length - 1, latestPosition.current + seconds) : latestPosition.current + seconds);
    player.seekBy(target - latestPosition.current);
    latestPosition.current = target;
    setClock((current) => ({ ...current, position: target }));
  }, [player]);
  // The viewer's choice goes through the player's change events: kept for the series like any other.
  const audioOptions = useMemo<VodTrackOption[]>(() => trackListing(tracks.audio, experience.get().audioLanguages, language).map(({ track, label, mark }) => ({
    key: track.id ?? trackKey(track), label, mark, active: trackKey(track) === tracks.audioKey,
    onSelect: () => { setNativeAudio(player, track); setTracks((current) => ({ ...current, audioKey: trackKey(track) })); },
  })), [language, player, tracks.audio, tracks.audioKey]);
  const subtitleOptions = useMemo<VodTrackOption[]>(() => [
    { key: 'off', label: tx('Désactivés', 'Off'), active: tracks.subtitleKey === 'off', onSelect: () => { setNativeSubtitle(player, null); setTracks((current) => ({ ...current, subtitleKey: 'off' })); } },
    // Subtitles set to off still list the app's language first.
    ...trackListing(tracks.subtitle, [experience.get().subtitleLanguage === 'off' ? language : experience.get().subtitleLanguage], language, true).map(({ track, label, mark }) => ({
      key: track.id ?? trackKey(track), label, mark, active: trackKey(track) === tracks.subtitleKey,
      onSelect: () => { setNativeSubtitle(player, track); setTracks((current) => ({ ...current, subtitleKey: trackKey(track) })); },
    })),
  ], [language, player, tracks.subtitle, tracks.subtitleKey, tx]);
  if (Platform.isTV) return <View testID="native-vod-viewport" style={styles.tvContainer}>
    <VideoView contentFit={preferences.getVideoContentFit()} nativeControls={false} onFirstFrameRender={onReady} player={player} style={StyleSheet.absoluteFill} />
    <VodRemoteChrome title={name} paused={paused} position={clock.position} duration={clock.duration} onTogglePause={togglePause} onSeek={seek} nextEpisode={nextEpisode} audio={audioOptions} subtitles={subtitleOptions} suppressed={remoteSuppressed || Boolean(problem)} />
    {problem && <View style={styles.error}><Text style={styles.errorTitle}>{problem.title}</Text><Text style={styles.errorDetail}>{problem.detail}</Text></View>}
  </View>;

  const frameHeight = viewport.width > 0 ? Math.max(1, Math.min((viewport.width - spacing.md * 2) * 9 / 16, viewport.height - spacing.md * 2 - spacing.sm - detailsHeight)) : undefined;
  return <View testID="native-vod-viewport" onLayout={({ nativeEvent: { layout } }) => setViewport({ width: layout.width, height: layout.height })} style={styles.container}>
    <View testID="native-vod-frame" style={[styles.frame, { height: frameHeight ?? 200 }]}>
      <VideoView allowsPictureInPicture contentFit={preferences.getVideoContentFit()} fullscreenOptions={{ enable: true }} nativeControls onFirstFrameRender={onReady} onFullscreenEnter={() => onFullscreenChange?.(true)} onFullscreenExit={() => onFullscreenChange?.(false)} player={player} startsPictureInPictureAutomatically style={styles.video} />
      {problem && <View style={styles.error}><Text style={styles.errorTitle}>{problem.title}</Text><Text style={styles.errorDetail}>{problem.detail}</Text></View>}
    </View>
    <View onLayout={({ nativeEvent: { layout } }) => setDetailsHeight(layout.height)} style={styles.details}><Text numberOfLines={2} style={styles.title}>{name}</Text>{nextEpisode && <Pressable accessibilityLabel={tx(`Lire l’épisode suivant, ${nextEpisode.name}`, `Play next episode, ${nextEpisode.name}`)} accessibilityRole="button" onPress={nextEpisode.onPress} style={styles.nextButton}><Text style={styles.nextLabel}>{tx('Épisode suivant', 'Next episode')}</Text></Pressable>}</View>
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', padding: spacing.md },
  tvContainer: { backgroundColor: colors.video, flex: 1 },
  frame: { backgroundColor: colors.video, position: 'relative', width: '100%' },
  video: { height: '100%', width: '100%' },
  details: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, justifyContent: 'space-between', marginTop: spacing.sm },
  title: { color: colors.text, flex: 1, fontSize: textScale.sectionTitle, fontWeight: '800', minWidth: 0 },
  nextButton: { backgroundColor: colors.surface, borderColor: colors.accentStrong, borderRadius: radii.pill, borderWidth: 1, minHeight: 48, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  nextLabel: { color: colors.text, fontSize: textScale.label, fontWeight: '800' },
  error: { alignSelf: 'center', backgroundColor: overlays.scrimStrong, padding: spacing.lg, position: 'absolute', top: '30%', width: '80%' },
  errorTitle: { color: colors.danger, fontSize: textScale.sectionTitle, fontWeight: '900', textAlign: 'center' },
  errorDetail: { color: colors.text, marginTop: spacing.sm, textAlign: 'center' },
});
