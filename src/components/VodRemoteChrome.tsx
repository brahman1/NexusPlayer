import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, Pressable, StyleSheet, useTVEventHandler, View, type View as ViewHandle } from 'react-native';
import { Text } from './NexusText';
import { useI18n } from '../i18n';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { formatTime } from '../services/playbackTime';

const textScale = typography.tv;

/** One press of Left or Right moves the film this far. */
export const VOD_SEEK_SECONDS = 10;
/** The bar hides after this long without a key press, unless the film is paused. */
export const VOD_CONTROLS_HIDE_MS = 4_000;

// react-native-tvos gives its views an imperative focus request: a preferred focus alone is not taken
// when the remote moves it.
const focusOn = (view: ViewHandle | null) => (view as unknown as { requestTVFocus?: () => void } | null)?.requestTVFocus?.();

type Props = {
  title: string;
  paused: boolean;
  /** Seconds played, and the length once known (0 before). */
  position: number;
  duration: number;
  onTogglePause: () => void;
  onSeek: (seconds: number) => void;
  nextEpisode?: { name: string; onPress: () => void };
  /** Another layer (the next-episode card) holds the remote: this one lets it be. */
  suppressed?: boolean;
};

/**
 * The remote on a TV, for films and episodes: the picture fills the screen and keeps the focus, so OK
 * pauses or plays at once, Left and Right go back or forward ten seconds, Down reaches « Épisode
 * suivant ». A bar with the title and the time shows after each key, then hides.
 */
export function VodRemoteChrome({ title, paused, position, duration, onTogglePause, onSeek, nextEpisode, suppressed }: Props) {
  const { tx } = useI18n();
  const [visible, setVisible] = useState(true);
  const [nextFocused, setNextFocused] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const anchor = useRef<ViewHandle>(null);
  const next = useRef<ViewHandle>(null);
  const clear = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = null; }, []);
  const hide = useCallback(() => { clear(); setVisible(false); setNextFocused(false); }, [clear]);
  const reveal = useCallback(() => {
    clear(); setVisible(true);
    if (!paused) timer.current = setTimeout(hide, VOD_CONTROLS_HIDE_MS);
  }, [clear, hide, paused]);
  // Shown as the film starts, and kept while it is paused.
  useEffect(() => {
    const initial = setTimeout(reveal, 0);
    return () => { clearTimeout(initial); clear(); };
  }, [reveal, clear]);
  // Back first hides the bar; the next Back leaves the player.
  useEffect(() => {
    if (!visible || suppressed) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { hide(); return true; });
    return () => subscription.remove();
  }, [hide, suppressed, visible]);
  // Down moves the focus to « Épisode suivant »; Up, or the bar hiding, gives it back to the picture.
  const onNext = nextFocused && visible && Boolean(nextEpisode);
  useEffect(() => {
    if (!Platform.isTV || suppressed) return;
    // A button shown by this very press is not on screen yet: asked once it is drawn.
    const frame = requestAnimationFrame(() => focusOn(onNext ? next.current : anchor.current));
    return () => cancelAnimationFrame(frame);
  }, [onNext, suppressed]);
  useTVEventHandler((event) => {
    // Once per press, on release: Android TV reports only the release of arrows and media keys.
    if (!Platform.isTV || suppressed || event.eventKeyAction === 0) return;
    const type = event.eventType;
    if (type === 'playPause') { onTogglePause(); reveal(); return; }
    if (!onNext && (type === 'right' || type === 'fastForward')) { onSeek(VOD_SEEK_SECONDS); reveal(); return; }
    if (!onNext && (type === 'left' || type === 'rewind')) { onSeek(-VOD_SEEK_SECONDS); reveal(); return; }
    if (type === 'down' && nextEpisode) { setNextFocused(true); reveal(); return; }
    if (type === 'up') { setNextFocused(false); reveal(); return; }
    if (type === 'down') reveal();
  });
  const progress = duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0;
  return <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
    {/* Holds the focus over the picture: OK on it pauses or plays. */}
    {!suppressed && <Pressable ref={anchor} testID="vod-remote-anchor" accessibilityRole="button" accessibilityLabel={paused ? tx('Reprendre la lecture', 'Resume playback') : tx('Mettre en pause', 'Pause playback')}
      hasTVPreferredFocus={!onNext} onPress={() => { onTogglePause(); reveal(); }} style={StyleSheet.absoluteFill} />}
    {visible && !suppressed && <View pointerEvents="box-none" testID="vod-remote-bar" style={StyleSheet.absoluteFill}>
      <LinearGradient pointerEvents="none" colors={['transparent', 'rgba(0,0,0,0.88)']} locations={[0.55, 1]} style={StyleSheet.absoluteFill} />
      <View pointerEvents="box-none" style={styles.bottom}>
        <View style={styles.heading}>
          <Ionicons color={colors.text} name={paused ? 'pause' : 'play'} size={30} />
          <Text numberOfLines={1} style={styles.title}>{title}</Text>
          {nextEpisode && <Pressable ref={next} accessibilityRole="button" accessibilityLabel={tx(`Lire l’épisode suivant, ${nextEpisode.name}`, `Play next episode, ${nextEpisode.name}`)} hasTVPreferredFocus={onNext}
            onFocus={() => setNextFocused(true)} onPress={nextEpisode.onPress} style={({ focused }) => [styles.next, focused && styles.nextFocused]}>
            <Ionicons color={colors.text} name="play-skip-forward" size={22} /><Text style={styles.nextLabel}>{tx('Épisode suivant', 'Next episode')}</Text>
          </Pressable>}
        </View>
        <View style={styles.track}><View style={[styles.played, { width: `${progress * 100}%` }]} /></View>
        <View style={styles.times}>
          <Text style={styles.time}>{formatTime(position)}</Text>
          <Text style={styles.hint}>{nextEpisode ? tx('OK : pause · ◀ ▶ : 10 s · ▼ : épisode suivant', 'OK: pause · ◀ ▶: 10 s · ▼: next episode') : tx('OK : pause · ◀ ▶ : 10 s', 'OK: pause · ◀ ▶: 10 s')}</Text>
          <Text style={styles.time}>{duration > 0 ? formatTime(duration) : '--:--'}</Text>
        </View>
      </View>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  bottom: { bottom: 0, gap: spacing.sm, left: 0, paddingBottom: spacing.xl, paddingHorizontal: spacing.xxl, position: 'absolute', right: 0 },
  heading: { alignItems: 'center', flexDirection: 'row', gap: spacing.md },
  title: { color: colors.text, flex: 1, fontSize: textScale.sectionTitle, fontWeight: '800', minWidth: 0 },
  track: { backgroundColor: 'rgba(255,255,255,0.24)', borderRadius: 3, height: 6, overflow: 'hidden' },
  played: { backgroundColor: colors.accent, height: '100%' },
  times: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  time: { color: colors.text, fontSize: textScale.label, fontVariant: ['tabular-nums'], fontWeight: '700' },
  hint: { color: colors.textMuted, fontSize: textScale.meta },
  next: { alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.14)', borderColor: 'transparent', borderRadius: radii.pill, borderWidth: 2, flexDirection: 'row', gap: spacing.sm, minHeight: 52, paddingHorizontal: spacing.lg },
  nextFocused: { backgroundColor: colors.accentSurface, borderColor: colors.focus },
  nextLabel: { color: colors.text, fontSize: textScale.label, fontWeight: '800' },
});
