import Slider from '@react-native-community/slider';
import { DoubleTapSeekLayer } from './PlayerGestures';
import { useScreenSize, touchTarget } from '../theme/screen';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LibVlcPlayerView, type LibVlcPlayerViewRef, type MediaTrack, type Tracks } from '../platform/vlc';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './NexusText';

import { WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { describePlaybackError } from '../services/playbackError';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { reachedSeekTarget } from '../services/playbackActivity';
import { vlcDecoderOptions } from '../services/runtimeDevice';
import { useI18n } from '../i18n';
import { experience } from '../storage/experience';
import { preferredTrack, rememberedTrack, trackChoice, trackDisplayName, trackListing } from '../services/trackPreferences';
import { preferences } from '../storage/preferences';
import { formatTime } from '../services/playbackTime';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

const savedProgress = new WatchProgressRepository();
const forgetfulProgress = { save: async () => undefined, finish: async () => undefined };
const VOD_PLAYER_OPTIONS = ['--network-caching=750', '--input-fast-seek', '--http-reconnect', ...vlcDecoderOptions()];

export type TrackedVideoPlayerProps = {
  mediaId: string;
  mediaKind: 'movie' | 'episode';
  name: string;
  nextEpisode?: { name: string; onPress: () => void };
  onEnded?: () => void | Promise<void>;
  onFatalError?: (message: string) => void;
  onFullscreenChange?: (fullscreen: boolean) => void;
  onReady?: () => void;
  /** Position, and the length once known, in seconds. */
  onProgress?: (seconds: number, duration?: number) => void;
  resumeSeconds: number;
  uri: string;
  /** The series of the episode: the audio and subtitles chosen in it are kept for its next episodes. */
  tracksFor?: string;
  /** Another layer over the picture (the next-episode card) holds the TV remote meanwhile. */
  remoteSuppressed?: boolean;
  /** False for a replay: nothing to resume later, no position is written. */
  remember?: boolean;
};

type TrackPanel = 'audio' | 'subtitle' | null;

function playableTracks(items: MediaTrack[]) {
  return items.filter((item, index) => item.id >= 0 && items.findIndex((candidate) => candidate.id === item.id) === index);
}

export function TrackedVideoPlayer({ mediaId, mediaKind, name, nextEpisode, onEnded, onFatalError, onFullscreenChange, onReady, onProgress, remember, resumeSeconds, tracksFor, uri }: TrackedVideoPlayerProps) {
  const progressRepository = remember === false ? forgetfulProgress : savedProgress;
  const { language, tx } = useI18n();
  const { height, compact } = useScreenSize();
  const playerRef = useRef<LibVlcPlayerViewRef>(null);
  const completed = useRef(false);
  const stoppedByUser = useRef(false);
  const latestPosition = useRef(resumeSeconds);
  const latestDuration = useRef(0);
  const latestRatio = useRef(0);
  const lastSavedAt = useRef(resumeSeconds);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const bufferingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekWatchdog = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekGeneration = useRef(0);
  const pendingSeek = useRef<number | null>(null);
  const seekDispatch = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trackResumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(resumeSeconds);
  const [scrubPosition, setScrubPosition] = useState(resumeSeconds);
  const [seeking, setSeeking] = useState(false);
  const [seekable, setSeekable] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [buffering, setBuffering] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const cinematic = fullscreen && !Platform.isTV && height < 520;
  const [pipActive, setPipActive] = useState(false);
  const [trackPanel, setTrackPanel] = useState<TrackPanel>(null);
  const [audioTracks, setAudioTracks] = useState<MediaTrack[]>([]);
  const [subtitleTracks, setSubtitleTracks] = useState<MediaTrack[]>([]);
  const [tracks, setTracks] = useState<Tracks>({ subtitle: -1 });
  const trackPreferencesApplied = useRef({ audio: false, subtitle: false });
  const [controlsVisible, setControlsVisible] = useState(true);
  const playbackError = error ? describePlaybackError(error) : null;
  const playerOptions = useMemo(
    () => resumeSeconds >= 10
      ? [...VOD_PLAYER_OPTIONS, `--start-time=${Math.floor(resumeSeconds)}`]
      : VOD_PLAYER_OPTIONS,
    [resumeSeconds],
  );

  const enqueueSave = useCallback((force = false) => {
    if (completed.current || pendingSeek.current !== null) return;
    const currentPosition = latestPosition.current;
    const currentDuration = latestDuration.current;
    if (!force && Math.abs(currentPosition - lastSavedAt.current) < 5) return;
    lastSavedAt.current = currentPosition;
    queue.current = queue.current
      .then(() => progressRepository.save(mediaId, mediaKind, currentPosition, currentDuration))
      .catch(() => undefined);
  }, [mediaId, mediaKind, progressRepository]);

  const finishPlayback = useCallback(() => {
    if (completed.current) return;
    completed.current = true;
    queue.current = queue.current
      .then(() => progressRepository.finish(mediaId, mediaKind, latestDuration.current))
      .catch(() => undefined)
      .then(() => onEnded?.())
      .catch(() => undefined);
  }, [mediaId, mediaKind, onEnded, progressRepository]);

  const clearBufferingTimer = useCallback(() => {
    if (bufferingTimer.current) clearTimeout(bufferingTimer.current);
    bufferingTimer.current = null;
  }, []);

  const scheduleBufferingIndicator = useCallback(() => {
    if (bufferingTimer.current) return;
    bufferingTimer.current = setTimeout(() => setBuffering(true), 650);
  }, []);

  const clearSeekWatchdog = useCallback(() => {
    if (seekWatchdog.current) clearTimeout(seekWatchdog.current);
    seekWatchdog.current = null;
  }, []);

  const clearControlsTimer = useCallback(() => {
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    controlsTimer.current = null;
  }, []);

  const revealControls = useCallback(() => {
    clearControlsTimer();
    setControlsVisible(true);
    if (fullscreen && !seeking && !trackPanel) controlsTimer.current = setTimeout(() => setControlsVisible(false), 3500);
  }, [clearControlsTimer, fullscreen, seeking, trackPanel]);

  useEffect(() => {
    clearControlsTimer();
    if (fullscreen && controlsVisible && !seeking && !trackPanel) controlsTimer.current = setTimeout(() => setControlsVisible(false), 3500);
    return clearControlsTimer;
  }, [clearControlsTimer, controlsVisible, fullscreen, seeking, trackPanel]);

  const command = useCallback((operation: () => unknown) => {
    void Promise.resolve().then(operation).catch(() => setNotice(tx('Commande du lecteur indisponible. Réessayez.', 'Player command unavailable. Try again.')));
  }, [tx]);

  const seekTo = useCallback((seconds: number) => {
    if (!seekable || latestDuration.current <= 0) return;
    const target = Math.max(0, Math.min(latestDuration.current || Number.MAX_SAFE_INTEGER, seconds));
    const generation = ++seekGeneration.current;
    pendingSeek.current = target;
    if (seekDispatch.current) clearTimeout(seekDispatch.current);
    setPosition(target);
    setScrubPosition(target);
    setNotice(null);
    clearBufferingTimer();
    clearSeekWatchdog();
    scheduleBufferingIndicator();
    seekWatchdog.current = setTimeout(() => {
      if (seekGeneration.current !== generation) return;
      clearBufferingTimer();
      setBuffering(false);
      pendingSeek.current = null;
      setPosition(latestPosition.current);
      setScrubPosition(latestPosition.current);
      setNotice(tx('La position demandée n’a pas été confirmée. Le serveur ou le fichier peut limiter l’avance rapide.', 'The requested position was not confirmed. The server or file may limit fast seeking.'));
    }, 8000);
    // Coalesce rapid button presses; do not restart playback for each seek.
    seekDispatch.current = setTimeout(() => {
      void playerRef.current?.seek(target / latestDuration.current, 'position').catch(() => {
        if (generation !== seekGeneration.current) return;
        pendingSeek.current = null;
        clearSeekWatchdog();
        clearBufferingTimer();
        setBuffering(false);
        setPosition(latestPosition.current);
        setNotice(tx('Impossible d’atteindre cette position dans le flux.', 'Unable to reach this position in the stream.'));
      });
    }, 150);
  }, [clearBufferingTimer, clearSeekWatchdog, scheduleBufferingIndicator, seekable, tx]);

  const seekBy = useCallback((seconds: number) => seekTo((pendingSeek.current ?? latestPosition.current) + seconds), [seekTo]);

  const togglePlayback = useCallback(() => {
    if (playing) command(() => playerRef.current?.pause());
    else { stoppedByUser.current = false; command(() => playerRef.current?.play()); }
  }, [command, playing]);

  const stopPlayback = useCallback(() => {
    stoppedByUser.current = true;
    if (seekDispatch.current) clearTimeout(seekDispatch.current);
    pendingSeek.current = null;
    clearSeekWatchdog();
    enqueueSave(true);
    command(() => playerRef.current?.stop());
    setPlaying(false);
  }, [clearSeekWatchdog, command, enqueueSave]);

  const toggleFullscreen = useCallback(async () => {
    const next = !fullscreen;
    clearControlsTimer();
    setControlsVisible(true);
    if (next) controlsTimer.current = setTimeout(() => setControlsVisible(false), 3500);
    setFullscreen(next);
    setTrackPanel(null);
    onFullscreenChange?.(next);
    if (!Platform.isTV) {
      try {
        if (next) await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
        else await ScreenOrientation.unlockAsync();
      } catch {
        setNotice(tx('La rotation automatique est indisponible sur cet appareil.', 'Automatic rotation is unavailable on this device.'));
      }
    }
  }, [clearControlsTimer, fullscreen, onFullscreenChange, tx]);

  const startPictureInPicture = useCallback(async (silent = false) => {
    try {
      await playerRef.current?.startPictureInPicture();
      if (!silent) setNotice(null);
    } catch {
      if (!silent) setNotice(tx('Le mode image dans l’image est indisponible pour cette lecture.', 'Picture in Picture is unavailable for this playback.'));
    }
  }, [tx]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'inactive' && playing && !pipActive) void startPictureInPicture(true);
      if (state !== 'active') enqueueSave(true);
    });
    return () => {
      subscription.remove();
      enqueueSave(true);
    };
  }, [enqueueSave, pipActive, playing, startPictureInPicture]);

  useEffect(() => () => {
    if (seekDispatch.current) clearTimeout(seekDispatch.current);
    if (trackResumeTimer.current) clearTimeout(trackResumeTimer.current);
    clearBufferingTimer();
    clearSeekWatchdog();
    clearControlsTimer();
    onFullscreenChange?.(false);
    if (!Platform.isTV) void ScreenOrientation.unlockAsync().catch(() => undefined);
  }, [clearBufferingTimer, clearControlsTimer, clearSeekWatchdog, onFullscreenChange]);

  const selectAudioTrack = useCallback((id: number) => {
    trackPreferencesApplied.current.audio = true;
    setTracks((current) => ({ ...current, audio: id }));
    const selected = audioTracks.find((track) => track.id === id);
    if (tracksFor && selected) experience.rememberSeriesTrack(tracksFor, 'audio', trackChoice(selected));
    const name = selected ? trackDisplayName(selected, audioTracks.indexOf(selected) + 1, language) : null;
    setNotice(name ? tx(`Langue audio : ${name}`, `Audio language: ${name}`) : null);
    if (trackResumeTimer.current) clearTimeout(trackResumeTimer.current);
    if (playing) trackResumeTimer.current = setTimeout(() => command(() => playerRef.current?.play()), 50);
  }, [audioTracks, command, language, playing, tracksFor, tx]);

  const selectSubtitleTrack = useCallback((id: number) => {
    trackPreferencesApplied.current.subtitle = true;
    setTracks((current) => ({ ...current, subtitle: id }));
    const selected = subtitleTracks.find((track) => track.id === id);
    if (tracksFor && (id === -1 || selected)) experience.rememberSeriesTrack(tracksFor, 'subtitle', id === -1 ? 'off' : trackChoice(selected!));
    const name = selected ? trackDisplayName(selected, subtitleTracks.indexOf(selected) + 1, language) : null;
    setNotice(id === -1 ? tx('Sous-titres désactivés.', 'Subtitles disabled.') : name ? tx(`Sous-titres : ${name}`, `Subtitles: ${name}`) : tx('Piste de sous-titres sélectionnée.', 'Subtitle track selected.'));
    if (trackResumeTimer.current) clearTimeout(trackResumeTimer.current);
    if (playing) trackResumeTimer.current = setTimeout(() => command(() => playerRef.current?.play()), 50);
  }, [command, language, playing, subtitleTracks, tracksFor, tx]);

  const displayedPosition = seeking ? scrubPosition : position;
  const buttons = <>
    <View style={styles.transportControls}>
      <ControlButton compact={compact} iconOnly={cinematic} icon="play-back" label="-10 s" onPress={() => void seekBy(-10)} style={styles.transportButton} />
      <ControlButton compact={compact} iconOnly={cinematic} icon={playing ? 'pause' : 'play'} label={playing ? tx('Pause', 'Pause') : tx('Lire', 'Play')} onPress={togglePlayback} primary style={styles.transportButton} />
      <ControlButton compact={compact} iconOnly={cinematic} icon="stop" label={tx('Arrêter', 'Stop')} onPress={stopPlayback} style={styles.transportButton} />
      <ControlButton compact={compact} iconOnly={cinematic} icon="play-forward" label="+30 s" onPress={() => void seekBy(30)} style={styles.transportButton} />
    </View>
    <View style={styles.secondaryControls}>
      {nextEpisode && <ControlButton accessibilityLabel={tx(`Lire l’épisode suivant, ${nextEpisode.name}`, `Play next episode, ${nextEpisode.name}`)} compact={compact} iconOnly={cinematic} icon="play-skip-forward" label={tx('Épisode suivant', 'Next episode')} onPress={nextEpisode.onPress} style={compact && styles.secondaryButtonCompact} />}
      <ControlButton compact={compact} iconOnly={cinematic} icon="volume-high" label="Audio" onPress={() => setTrackPanel((value) => value === 'audio' ? null : 'audio')} style={compact && styles.secondaryButtonCompact} />
      <ControlButton compact={compact} iconOnly={cinematic} icon="text" label={tx('Sous-titres', 'Subtitles')} onPress={() => setTrackPanel((value) => value === 'subtitle' ? null : 'subtitle')} style={compact && styles.secondaryButtonCompact} />
      {!Platform.isTV && <ControlButton compact={compact} iconOnly={cinematic} icon="albums-outline" label={tx('Image dans l’image', 'Picture in Picture')} onPress={() => void startPictureInPicture()} style={compact && styles.secondaryButtonCompact} />}
      <ControlButton compact={compact} iconOnly={cinematic} icon={fullscreen ? 'contract' : 'expand'} label={fullscreen ? tx('Quitter le plein écran', 'Exit full screen') : tx('Plein écran', 'Full screen')} onPress={() => void toggleFullscreen()} style={compact && styles.secondaryButtonCompact} />
    </View>
  </>;

  return <View style={[styles.container, compact && styles.containerCompact, fullscreen && styles.containerFullscreen]}>
    <StatusBar hidden={fullscreen} />
    <View style={[styles.playerFrame, fullscreen && styles.playerFrameFullscreen]}>
      <LibVlcPlayerView
        ref={playerRef}
        aspectRatio={fullscreen ? undefined : '16:9'}
        autoplay
        contentFit={preferences.getVideoContentFit()}
        onBuffering={({ value }) => {
          if (value >= 100) {
            clearBufferingTimer();
            setBuffering(false);
          } else {
            scheduleBufferingIndicator();
          }
        }}
        onEncounteredError={({ message }) => {
          clearBufferingTimer();
          clearSeekWatchdog();
          setBuffering(false);
          setError(message);
          onFatalError?.(message);
        }}
        onESAdded={({ audio, subtitle }) => {
          setAudioTracks(playableTracks(audio));
          setSubtitleTracks(playableTracks(subtitle));
          const choices = experience.get();
          // What was chosen in this series first, then the viewer's languages.
          const series = tracksFor ? experience.seriesTracks(tracksFor) : null;
          const preferredAudio = rememberedTrack(playableTracks(audio), series?.audio) ?? preferredTrack(playableTracks(audio), choices.audioLanguages);
          const subtitleOff = series?.subtitle === 'off';
          const preferredSubtitle = series?.subtitle === 'off' ? undefined : rememberedTrack(playableTracks(subtitle), series?.subtitle) ?? preferredTrack(playableTracks(subtitle), [choices.subtitleLanguage]);
          if (preferredAudio && !trackPreferencesApplied.current.audio) {
            trackPreferencesApplied.current.audio = true;
            setTracks((value) => ({ ...value, audio: preferredAudio.id }));
          }
          if ((preferredSubtitle || subtitleOff) && !trackPreferencesApplied.current.subtitle) {
            trackPreferencesApplied.current.subtitle = true;
            setTracks((value) => ({ ...value, subtitle: preferredSubtitle ? preferredSubtitle.id : -1 }));
          }
        }}
        onFirstPlay={({ media }) => {
          clearBufferingTimer();
          const seconds = Math.max(0, media.length / 1000);
          latestDuration.current = seconds;
          setDuration(seconds);
          setSeekable(media.seekable);
          setBuffering(false);
          onReady?.();
        }}
        onPaused={() => setPlaying(false)}
        onPictureInPictureStart={() => setPipActive(true)}
        onPictureInPictureStop={() => setPipActive(false)}
        onPlaying={() => {
          clearBufferingTimer();
          setPlaying(true);
          setBuffering(false);
          setError(null);
          onReady?.();
        }}
        onPositionChanged={({ value }) => { latestRatio.current = value; }}
        onStopped={() => {
          clearBufferingTimer();
          clearSeekWatchdog();
          setPlaying(false);
          setBuffering(false);
          if (!stoppedByUser.current && pendingSeek.current === null && latestRatio.current >= 0.98) finishPlayback();
          else enqueueSave(true);
        }}
        onTimeChanged={({ value }) => {
          const seconds = Math.max(0, value / 1000);
          if (pendingSeek.current !== null) {
            if (!reachedSeekTarget(seconds, pendingSeek.current)) return;
            pendingSeek.current = null;
            clearSeekWatchdog();
            setNotice(null);
          }
          clearBufferingTimer();
          setBuffering(false);
          // Ignore early zero timestamps while VLC opens directly at the resume position.
          if (resumeSeconds >= 10 && latestPosition.current === resumeSeconds && seconds < 1) return;
          latestPosition.current = seconds;
          onProgress?.(seconds, latestDuration.current || undefined);
          if (!seeking) {
            setPosition(seconds);
            setScrubPosition(seconds);
          }
          enqueueSave();
        }}
        options={playerOptions}
        pictureInPicture
        source={uri}
        style={styles.video}
        tracks={tracks}
      />
      {/* Phones: a tap shows or hides the controls in full screen, a double tap on a side jumps 10 seconds. */}
      {!Platform.isTV ? <DoubleTapSeekLayer accessibilityLabel={fullscreen && controlsVisible ? tx('Masquer les commandes', 'Hide controls') : tx('Afficher les commandes', 'Show controls')} seekable={seekable && duration > 0} onSeek={(seconds) => void seekBy(seconds)} onTap={() => { if (!fullscreen) return; if (controlsVisible) { clearControlsTimer(); setControlsVisible(false); } else revealControls(); }} />
        : fullscreen && <Pressable accessibilityLabel={controlsVisible ? tx('Masquer les commandes', 'Hide controls') : tx('Afficher les commandes', 'Show controls')} accessibilityRole="button" onPress={() => { if (controlsVisible) { clearControlsTimer(); setControlsVisible(false); } else revealControls(); }} style={styles.fullscreenTouchLayer} />}
      {buffering && !playbackError && <ActivityIndicator color={colors.accentStrong} size="large" style={styles.loading} />}
      {playbackError && <View accessibilityRole="alert" style={styles.errorPanel}><Text style={styles.errorTitle}>{playbackError.title}</Text><Text style={styles.errorDetail}>{playbackError.detail}</Text></View>}
    </View>

    {(!fullscreen || controlsVisible) && <View onTouchStart={revealControls} style={[styles.controlPanel, fullscreen && styles.controlPanelFullscreen]}>
      <View style={styles.timeline}>
        <Slider
          accessibilityLabel={tx('Position de lecture', 'Playback position')}
          disabled={!seekable || duration <= 0}
          maximumTrackTintColor={colors.surfaceRaised}
          maximumValue={Math.max(duration, 1)}
          minimumTrackTintColor={colors.accentStrong}
          minimumValue={0}
          onSlidingComplete={(value) => { setSeeking(false); void seekTo(value); }}
          onSlidingStart={() => { setSeeking(true); clearBufferingTimer(); clearControlsTimer(); }}
          onValueChange={setScrubPosition}
          step={1}
          style={styles.slider}
          thumbTintColor={colors.text}
          value={Math.min(displayedPosition, Math.max(duration, 1))}
        />
        <View style={styles.timeRow}><Text style={styles.time}>{formatTime(displayedPosition)}</Text><Text style={styles.time}>{duration > 0 ? formatTime(duration) : '--:--'}</Text></View>
      </View>

      {cinematic ? <ScrollView horizontal contentContainerStyle={styles.cinematicToolbar} showsHorizontalScrollIndicator={false}>{buttons}</ScrollView> : buttons}

      {trackPanel === 'audio' && <TrackSelector languages={experience.get().audioLanguages} emptyLabel={tx('Aucune autre piste audio détectée', 'No other audio track detected')} label={tx('Langue audio', 'Audio language')} onSelect={selectAudioTrack} selectedId={tracks.audio} tracks={audioTracks} />}
      {trackPanel === 'subtitle' && <TrackSelector allowDisabled languages={[experience.get().subtitleLanguage]} emptyLabel={tx('Aucun sous-titre intégré détecté dans cette vidéo', 'No embedded subtitles detected in this video')} label={tx('Sous-titres', 'Subtitles')} onSelect={selectSubtitleTrack} selectedId={tracks.subtitle} tracks={subtitleTracks} />}
      {notice && <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text>}
      {!fullscreen && <Text numberOfLines={2} style={styles.title}>{name}</Text>}
      {!fullscreen && resumeSeconds >= 10 && <Text style={styles.resume}>{tx('Reprise à', 'Resuming at')} {formatTime(resumeSeconds)}</Text>}
    </View>}
  </View>;
}

/** A track list: the user's languages first, marked, so the French track is the first one on a French setup. */
function TrackSelector({ allowDisabled = false, emptyLabel, label, languages, onSelect, selectedId, tracks }: { allowDisabled?: boolean; emptyLabel: string; label: string; languages: string[]; onSelect: (id: number) => void; selectedId?: number; tracks: MediaTrack[] }) {
  const { language, tx } = useI18n();
  // A French soundtrack is "VF" to French viewers; subtitles and other languages show their code.
  const listing = trackListing(tracks, languages, language, allowDisabled);
  return <View style={styles.trackPanel}>
    <Text style={styles.trackTitle}>{label}</Text>
    {tracks.length === 0 && !allowDisabled ? <Text style={styles.trackEmpty}>{emptyLabel}</Text> : <ScrollView contentContainerStyle={styles.trackList} horizontal showsHorizontalScrollIndicator={false}>
      {allowDisabled && <TrackButton active={selectedId === -1 || selectedId === undefined} label={tx('Désactivés', 'Off')} onPress={() => onSelect(-1)} />}
      {listing.map(({ track, label: name, mark }) => <TrackButton active={track.id === selectedId} key={track.id} label={name} mark={mark} onPress={() => onSelect(track.id)} />)}
      {tracks.length === 0 && <Text style={styles.trackEmpty}>{emptyLabel}</Text>}
    </ScrollView>}
  </View>;
}

function TrackButton({ active, label, mark, onPress }: { active: boolean; label: string; mark?: string | null; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={({ focused }) => [styles.trackButton, active && styles.trackButtonActive, focused && styles.controlButtonFocused]}>
    {mark && <Text style={styles.trackMark}>{mark}</Text>}<Text style={styles.trackButtonText}>{active ? `✓ ${label}` : label}</Text>
  </Pressable>;
}

function ControlButton({ accessibilityLabel, compact = false, iconOnly = false, icon, label, onPress, primary = false, style }: { accessibilityLabel?: string; compact?: boolean; iconOnly?: boolean; icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; primary?: boolean; style?: StyleProp<ViewStyle> }) {
  return <Pressable accessibilityLabel={accessibilityLabel ?? label} accessibilityRole="button" onPress={onPress} style={({ focused, pressed }) => [styles.controlButton, compact && styles.controlButtonCompact, primary && styles.controlButtonPrimary, (focused || pressed) && styles.controlButtonFocused, style, iconOnly && styles.iconOnlyButton]}>
    <Ionicons color={colors.text} name={icon} size={compact ? 19 : 22} />
    {!iconOnly && <Text adjustsFontSizeToFit maxFontSizeMultiplier={1.25} numberOfLines={1} style={[styles.controlLabel, compact && styles.controlLabelCompact]}>{label}</Text>}
  </Pressable>;
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', padding: spacing.lg },
  containerCompact: { justifyContent: 'flex-start', padding: 12 },
  containerFullscreen: { backgroundColor: '#000', padding: 0 },
  playerFrame: { aspectRatio: 16 / 9, backgroundColor: '#000', position: 'relative', width: '100%' },
  playerFrameFullscreen: { aspectRatio: undefined, flex: 1 },
  video: { flex: 1 },
  loading: { alignSelf: 'center', bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
  fullscreenTouchLayer: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 1 },
  controlPanel: { width: '100%' },
  controlPanelFullscreen: { backgroundColor: 'rgba(3, 6, 13, 0.82)', bottom: 0, left: 0, padding: spacing.md, position: 'absolute', right: 0, zIndex: 2 },
  timeline: { marginTop: spacing.sm },
  slider: { height: 38, width: '100%' },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -spacing.xs },
  time: { color: colors.textMuted, fontSize: textScale.meta, fontVariant: ['tabular-nums'] },
  transportControls: { alignItems: 'stretch', flexDirection: 'row', gap: spacing.sm, justifyContent: 'center', paddingVertical: spacing.sm },
  transportButton: { flex: 1, minWidth: 0 },
  secondaryControls: { alignItems: 'stretch', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, justifyContent: 'center', paddingBottom: spacing.sm },
  secondaryButtonCompact: { flexBasis: '47%', flexGrow: 1, minWidth: 0 },
  cinematicToolbar: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm },
  iconOnlyButton: { flex: 0, flexBasis: 48, flexGrow: 0, flexShrink: 0, minWidth: 48, paddingHorizontal: 0, width: 48 },
  controlButton: { alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radii.pill, borderWidth: 1, flexDirection: 'row', gap: spacing.sm, justifyContent: 'center', minHeight: 48, minWidth: 96, paddingHorizontal: spacing.md },
  controlButtonCompact: { gap: spacing.xs, minWidth: 0, paddingHorizontal: spacing.sm },
  controlButtonPrimary: { backgroundColor: colors.accent, borderColor: colors.accentStrong },
  controlButtonFocused: { borderColor: colors.focus, borderWidth: 3, transform: [{ scale: 1.04 }] },
  controlLabel: { color: colors.text, fontSize: textScale.label, fontWeight: '800' },
  controlLabelCompact: { fontSize: textScale.badge },
  trackPanel: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, marginTop: spacing.sm, padding: spacing.sm },
  trackTitle: { color: colors.text, fontSize: textScale.label, fontWeight: '900', marginBottom: spacing.xs },
  trackList: { alignItems: 'center', gap: spacing.sm },
  trackMark: { backgroundColor: colors.accent, borderRadius: radii.sm, color: colors.onAccent, fontSize: textScale.badge, fontWeight: '700', overflow: 'hidden', paddingHorizontal: 5, paddingVertical: 1 },
  trackButton: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs, backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderRadius: radii.pill, borderWidth: 1, minHeight: touchTarget(42), paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  trackButtonActive: { backgroundColor: colors.accentSurface, borderColor: colors.accentStrong },
  trackButtonText: { color: colors.text, fontWeight: '700' },
  trackEmpty: { color: colors.textMuted, paddingVertical: spacing.sm },
  notice: { color: colors.warning, fontSize: textScale.meta, marginTop: spacing.xs, textAlign: 'center' },
  title: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '800', marginTop: spacing.sm },
  resume: { color: colors.accentStrong, fontSize: textScale.label, marginTop: spacing.xs },
  errorPanel: { alignSelf: 'center', backgroundColor: 'rgba(24, 12, 18, 0.96)', borderColor: colors.danger, borderRadius: 12, borderWidth: 1, maxWidth: 760, padding: spacing.lg, position: 'absolute', top: '28%', width: '78%' },
  errorTitle: { color: colors.danger, fontSize: textScale.sectionTitle, fontWeight: '900', textAlign: 'center' },
  errorDetail: { color: colors.text, fontSize: textScale.body, lineHeight: 24, marginTop: spacing.sm, textAlign: 'center' },
});
