import { useEvent, useEventListener } from 'expo';
import { useVideoPlayer, VideoView, type VideoPlayer, type VideoSource, type AudioTrack, type SubtitleTrack } from 'expo-video';
import { LibVlcPlayerView, type LibVlcPlayerViewRef, type MediaTrack, type Tracks } from '../platform/vlc';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';
import { useLiveStallWatchdog } from '../hooks/useLiveStallWatchdog';
import { usePlaybackActivity } from '../hooks/usePlaybackActivity';
import { useI18n } from '../i18n';
import { explainPlaybackError } from '../services/playerDiagnostics';
import { isRecoverableLiveError, LIVE_RESUME_MAX_AWAY_MS, liveReconnectDelay, MAX_LIVE_RECONNECT_ATTEMPTS } from '../services/liveReconnect';
import { vlcDecoderOptions } from '../services/runtimeDevice';
import type { Channel } from '../types/domain';
import { colors, typography } from '../theme/tokens';
import { ActionButton } from './NexusUI';
import { experience } from '../storage/experience';
import { preferredTrack, trackDisplayName } from '../services/trackPreferences';
import type { PictureFit, PlaybackTrackOptions } from './PlaybackTrackOptions';
import { setNativeAudio, setNativeSubtitle } from '../services/nativeTrackSelection';
import { livePictureInPicture } from '../services/livePictureInPicture';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

const LIVE_VLC_OPTIONS = ['--network-caching=1200', '--http-reconnect', '--clock-jitter=0', '--http-user-agent=VLC/3.0.20 LibVLC/3.0.20', ...vlcDecoderOptions()];
type Props = { channel: Channel; paused: boolean; muted: boolean; retryAttempt: number;
  onAutomaticRetry: () => void; onRetry: () => void; onEngineFailure: () => void; onEngineReady: () => void; onProblem: (failed: boolean) => void;
  /** The picture stopped moving while it should play, since `frozenAt` (see useLiveStallWatchdog). */
  onStall: (frozenAt: number) => void;
  /** The system paused the player while the app is in front (another app took the sound): show it paused. */
  onSystemPause: () => void;
  /** Back in the app after a long time away: the live opens again at its edge rather than resume behind. */
  onReopen: () => void;
  /** This player opens again a live that froze: the wait reads as a reconnection. */
  reconnecting?: boolean;
  onViewed?: (seconds: number) => void; onTracks?: (options: PlaybackTrackOptions | null) => void; contentFit?: PictureFit };

function useNativeTracks(player: VideoPlayer, publish?: Props['onTracks']) {
  const { language } = useI18n();
  const [audio, setAudio] = useState<AudioTrack[]>([]);
  const [subtitles, setSubtitles] = useState<SubtitleTrack[]>([]);
  const [audioId, setAudioId] = useState<string | null>(null);
  const [subtitleId, setSubtitleId] = useState<string | null>(null);
  useEventListener(player, 'sourceLoad', ({ availableAudioTracks, availableSubtitleTracks }) => {
    setAudio(availableAudioTracks); setSubtitles(availableSubtitleTracks);
    const choices = experience.get();
    const chosen = preferredTrack(availableAudioTracks, choices.liveLanguages);
    const subtitle = preferredTrack(availableSubtitleTracks, [choices.subtitleLanguage]);
    if (chosen) setNativeAudio(player, chosen);
    setNativeSubtitle(player, subtitle ?? null);
    const index = availableAudioTracks.indexOf(chosen ?? player.audioTrack!);
    setAudioId(index >= 0 ? String(index) : null); setSubtitleId(subtitle ? String(availableSubtitleTracks.indexOf(subtitle)) : null);
  });
  const selectAudio = useCallback((id: string) => { const track = audio[Number(id)]; if (track) { setNativeAudio(player, track); setAudioId(id); } }, [audio, player]);
  const selectSubtitle = useCallback((id: string | null) => { setNativeSubtitle(player, id === null ? null : subtitles[Number(id)] ?? null); setSubtitleId(id); }, [subtitles, player]);
  useEffect(() => {
    publish?.({ audio: audio.map((track, index) => ({ id: String(index), label: trackDisplayName(track, index + 1, language) })), subtitles: subtitles.map((track, index) => ({ id: String(index), label: trackDisplayName(track, index + 1, language) })), audioId, subtitleId, selectAudio, selectSubtitle });
  }, [audio, subtitles, audioId, subtitleId, selectAudio, selectSubtitle, publish, language]);
  useEffect(() => () => publish?.(null), [publish]);
}

function setMuted(player: VideoPlayer, muted: boolean) { player.muted = muted; }

function Loading({ reconnecting }: { reconnecting?: boolean }) {
  const { tx } = useI18n();
  return <View pointerEvents="none" style={styles.loading}><ActivityIndicator color={colors.accent} size="large" /><Text style={styles.loadingText}>{reconnecting ? tx('Reconnexion au direct…', 'Reconnecting to live TV…') : tx('Connexion au direct…', 'Connecting to live TV…')}</Text></View>;
}

function PlaybackProblem({ message, retry, reconnect }: { message: string; retry: () => void; reconnect?: string }) {
  const { tx } = useI18n();
  const problem = explainPlaybackError(message);
  return <ScrollView accessibilityRole="alert" style={styles.problem} contentContainerStyle={styles.problemContent}><Text style={styles.problemTitle}>{problem.title}</Text><Text style={styles.problemDetail}>{problem.detail}</Text>{reconnect && <Text style={styles.reconnect}>{reconnect}</Text>}<ActionButton label={tx('Réessayer', 'Try again')} onPress={retry} variant="secondary" /></ScrollView>;
}

export function NativeLiveSurface({ channel, paused, muted, onAutomaticRetry, onRetry, onEngineFailure, onEngineReady, retryAttempt, onProblem, onStall, onSystemPause, onReopen, reconnecting, onTracks, onViewed, contentFit = 'contain' }: Props) {
  const { tx } = useI18n();
  const [firstFrame, setFirstFrame] = useState(false);
  const view = useRef<VideoView>(null);
  useEffect(() => livePictureInPicture.register(() => view.current?.startPictureInPicture()), []);
  const source: VideoSource = channel.streamUrl.toLowerCase().includes('.m3u8') ? { uri: channel.streamUrl, contentType: 'hls' } : { uri: channel.streamUrl };
  const player = useVideoPlayer(source, (instance) => {
    instance.timeUpdateEventInterval = 0.5;
    instance.bufferOptions = { maxBufferBytes: 0, minBufferForPlayback: 1.5, preferredForwardBufferDuration: 6 };
    instance.play();
  });
  const { status, error } = useEvent(player, 'statusChange', { status: player.status });
  const activity = usePlaybackActivity();
  useNativeTracks(player, onTracks);
  // After the first picture, a live that stops moving without an error (a ready player whose clock
  // stands still, a stream that ended) is opened again: the startup watchdog below no longer runs.
  const watchdog = useLiveStallWatchdog(firstFrame && !paused && status !== 'error', { onStall, onSystemPause, onResume: (away) => { if (away > LIVE_RESUME_MAX_AWAY_MS) onReopen(); else player.play(); } });
  // On a live HLS stream the position is counted from the start of the provider's window, which moves on
  // even while the picture stands still: only a position moving forward is the picture moving.
  const lastPosition = useRef(Number.NEGATIVE_INFINITY);
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const forward = currentTime > lastPosition.current;
    lastPosition.current = currentTime;
    if (!activity.onProgress(currentTime)) return;
    if (forward) watchdog.advanced();
    if (!paused) onViewed?.(currentTime);
  });
  useEventListener(player, 'playToEnd', () => watchdog.trip());
  // A ready player that stops playing while the app did not pause it was paused by the system (buffering is
  // 'loading'). Paused while it was loading, it only turns ready without playing: no playing change then.
  const pausedBySystem = () => !player.playing && player.status === 'readyToPlay';
  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (!isPlaying && !paused) watchdog.systemPaused(pausedBySystem);
  });
  useEventListener(player, 'statusChange', ({ status: next }) => {
    activity.onBuffering(next === 'loading' ? 0 : 100);
    if (next === 'readyToPlay' && !paused && !player.playing) watchdog.systemPaused(pausedBySystem);
  });
  const reconnectPending = status === 'error' && isRecoverableLiveError(error?.message) && retryAttempt < MAX_LIVE_RECONNECT_ATTEMPTS;
  useEffect(() => onProblem(status === 'error'), [onProblem, status]);
  useEffect(() => setMuted(player, muted), [muted, player]);
  useEffect(() => { if (paused) player.pause(); else player.play(); }, [paused, player]);
  useEffect(() => {
    if (paused || firstFrame || status === 'error') return;
    const timer = setTimeout(onEngineFailure, 10_000);
    return () => clearTimeout(timer);
  }, [channel.streamUrl, firstFrame, onEngineFailure, paused, status]);
  useEffect(() => {
    if (status === 'error') onEngineFailure();
    if (!reconnectPending || paused) return;
    const timer = setTimeout(onAutomaticRetry, liveReconnectDelay(retryAttempt));
    return () => clearTimeout(timer);
  }, [onAutomaticRetry, onEngineFailure, onEngineReady, paused, reconnectPending, retryAttempt, status]);
  return <View style={styles.surface}>
    <VideoView ref={view} allowsPictureInPicture contentFit={contentFit} fullscreenOptions={{ enable: false }} nativeControls={false} onFirstFrameRender={() => { setFirstFrame(true); onEngineReady(); }} player={player} startsPictureInPictureAutomatically={!Platform.isTV} style={styles.video} />
    {((status === 'loading' && activity.buffering) || watchdog.stalled) && !paused && <Loading reconnecting={reconnecting || watchdog.stalled} />}
    {status === 'error' && <PlaybackProblem message={error?.message ?? tx('Lecture impossible', 'Playback failed')} retry={onRetry} reconnect={reconnectPending ? tx(`Reconnexion ${retryAttempt + 1}/${MAX_LIVE_RECONNECT_ATTEMPTS}…`, `Reconnecting ${retryAttempt + 1}/${MAX_LIVE_RECONNECT_ATTEMPTS}…`) : undefined} />}
  </View>;
}

export function VlcLiveSurface({ channel, paused, muted, onEngineFailure, onEngineReady, onRetry, onProblem, onStall, onSystemPause, onReopen, reconnecting, onTracks, onViewed, contentFit = 'contain' }: Props) {
  const { language, tx } = useI18n();
  const player = useRef<LibVlcPlayerViewRef | null>(null);
  const activity = usePlaybackActivity();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // VLC stops right after an error: that stop is the error's, already handled, not a stream that ended.
  const failed = useRef(false);
  const playing = useRef(false);
  useEffect(() => livePictureInPicture.register(() => player.current?.startPictureInPicture()), []);
  const watchdog = useLiveStallWatchdog(ready && !paused && !error, { onStall, onSystemPause, onResume: (away) => { if (away > LIVE_RESUME_MAX_AWAY_MS) onReopen(); else void player.current?.play().catch(() => undefined); } });
  const [audio, setAudio] = useState<MediaTrack[]>([]);
  const [subtitles, setSubtitles] = useState<MediaTrack[]>([]);
  const [tracks, setTracks] = useState<Tracks>({ subtitle: -1 });
  const selectedOnce = useRef({ audio: false, subtitle: false });
  const selectAudio = useCallback((id: string) => { selectedOnce.current.audio = true; setTracks((value) => ({ ...value, audio: Number(id) })); }, []);
  const selectSubtitle = useCallback((id: string | null) => { selectedOnce.current.subtitle = true; setTracks((value) => ({ ...value, subtitle: id === null ? -1 : Number(id) })); }, []);
  useEffect(() => {
    onTracks?.({ audio: audio.map((track, index) => ({ id: String(track.id), label: trackDisplayName(track, index + 1, language) })), subtitles: subtitles.map((track, index) => ({ id: String(track.id), label: trackDisplayName(track, index + 1, language) })), audioId: tracks.audio === undefined ? null : String(tracks.audio), subtitleId: tracks.subtitle === undefined || tracks.subtitle < 0 ? null : String(tracks.subtitle), selectAudio, selectSubtitle });
  }, [audio, subtitles, tracks, selectAudio, selectSubtitle, onTracks, language]);
  useEffect(() => () => onTracks?.(null), [onTracks]);
  useEffect(() => onProblem(Boolean(error)), [error, onProblem]);
  useEffect(() => {
    const operation = paused ? player.current?.pause() : player.current?.play();
    void operation?.catch(() => undefined);
  }, [paused]);
  useEffect(() => {
    if (paused || ready || error) return;
    const timer = setTimeout(() => { setError(tx('Délai de connexion dépassé pour ce flux.', 'Connection timed out for this stream.')); onEngineFailure(); }, 10_000);
    return () => clearTimeout(timer);
  }, [error, onEngineFailure, paused, ready, tx]);
  return <View style={styles.surface}>
    <LibVlcPlayerView ref={player} autoplay={!paused} mute={muted} tracks={tracks} contentFit={contentFit} options={LIVE_VLC_OPTIONS} pictureInPicture={!Platform.isTV} source={channel.streamUrl} style={styles.video}
      onESAdded={({ audio: availableAudio, subtitle }) => {
        const audios = availableAudio.filter((track) => track.id >= 0); const subs = subtitle.filter((track) => track.id >= 0);
        setAudio(audios); setSubtitles(subs);
        const choices = experience.get(); const chosen = preferredTrack(audios, choices.liveLanguages); const sub = preferredTrack(subs, [choices.subtitleLanguage]);
        if (chosen && !selectedOnce.current.audio) selectAudio(String(chosen.id));
        if (sub && !selectedOnce.current.subtitle) selectSubtitle(String(sub.id));
      }}
      onBuffering={({ value }) => activity.onBuffering(value)}
      onTimeChanged={({ value }) => { if (activity.onProgress(value / 1000)) { watchdog.advanced(); if (!paused) onViewed?.(value / 1000); if (!ready) { setReady(true); onEngineReady(); } } }}
      onEncounteredError={({ message }) => { failed.current = true; setError(message); onEngineFailure(); }}
      onStopped={() => { playing.current = false; if (!failed.current) watchdog.trip(); }}
      // VLC pauses only when asked: by the app (`paused`), or by the system (the background, another app's sound).
      onPaused={() => { playing.current = false; if (!paused) watchdog.systemPaused(() => !playing.current); }}
      // VLC says it plays again after each pause: only its first start, or a start after an error, is news.
      onPlaying={() => { playing.current = true; activity.onPlaying(); if (!ready || error) { failed.current = false; setReady(true); setError(null); onEngineReady(); } }} />
    {(activity.buffering || watchdog.stalled) && !error && !paused && <Loading reconnecting={reconnecting || watchdog.stalled} />}
    {error && <PlaybackProblem message={error} retry={onRetry} />}
  </View>;
}

const styles = StyleSheet.create({
  surface: { flex: 1, width: '100%', height: '100%' }, video: { width: '100%', height: '100%' },
  loading: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: 'rgba(0,0,0,0.25)' }, loadingText: { color: colors.text, fontSize: textScale.meta, fontWeight: '700' },
  problem: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 60, backgroundColor: 'rgba(11,13,18,0.92)' }, problemContent: { padding: 18, gap: 10 },
  problemTitle: { color: colors.text, fontSize: textScale.body, fontWeight: '800' }, problemDetail: { color: colors.textMuted, fontSize: textScale.meta, lineHeight: 19 }, reconnect: { color: colors.warning, fontSize: textScale.meta },
});
