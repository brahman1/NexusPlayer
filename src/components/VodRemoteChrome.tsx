import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, TVFocusGuideView, useTVEventHandler, View, type View as ViewHandle } from 'react-native';
import { Text } from './NexusText';
import { useI18n } from '../i18n';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { formatTime } from '../services/playbackTime';

const textScale = typography.tv;

/** One press of Left or Right moves the film this far. */
export const VOD_SEEK_SECONDS = 10;
/** The bar hides after this long without a key press, unless the film is paused or a list is open. */
export const VOD_CONTROLS_HIDE_MS = 4_000;

// react-native-tvos gives its views an imperative focus request: a preferred focus alone is not taken
// when the remote moves it.
const focusOn = (view: ViewHandle | null | undefined) => (view as unknown as { requestTVFocus?: () => void } | null | undefined)?.requestTVFocus?.();

/** One audio or subtitle track, as the viewer reads it. */
export type VodTrackOption = { key: string; label: string; mark?: string | null; active: boolean; onSelect: () => void };
type Panel = 'audio' | 'subtitle';
type Action = { key: Panel | 'next'; icon: keyof typeof Ionicons.glyphMap; label: string; hint: string; accessibilityLabel: string; onPress: () => void };

type Props = {
  title: string;
  paused: boolean;
  /** Seconds played, and the length once known (0 before). */
  position: number;
  duration: number;
  onTogglePause: () => void;
  onSeek: (seconds: number) => void;
  nextEpisode?: { name: string; onPress: () => void };
  /** The soundtracks, and the subtitles with « Désactivés » first: a button shows when there is a choice. */
  audio?: VodTrackOption[];
  subtitles?: VodTrackOption[];
  /** Another layer (the next-episode card) holds the remote: this one lets it be. */
  suppressed?: boolean;
};

/**
 * The remote on a TV, for films and episodes: the picture fills the screen and keeps the focus, so OK
 * pauses or plays at once, Left and Right go back or forward ten seconds. Down reaches the buttons of
 * the bar (Audio, Sous-titres, Épisode suivant), Up gives the focus back to the picture. A bar with the
 * title and the time shows after each key, then hides.
 */
export function VodRemoteChrome({ title, paused, position, duration, onTogglePause, onSeek, nextEpisode, audio, subtitles, suppressed }: Props) {
  const { tx } = useI18n();
  const [visible, setVisible] = useState(true);
  const [inBar, setInBar] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const anchor = useRef<ViewHandle>(null);
  const buttons = useRef<Partial<Record<Action['key'], ViewHandle | null>>>({});
  const chosen = useRef<ViewHandle>(null);
  // The button the focus was last on: the bar comes back to it, and a closed list gives it back.
  const [lastButton, setLastButton] = useState<Action['key'] | null>(null);

  const actions: Action[] = [];
  if (audio && audio.length > 1) actions.push({ key: 'audio', icon: 'volume-high', label: 'Audio', hint: 'audio', accessibilityLabel: tx('Choisir la langue audio', 'Choose the audio language'), onPress: () => setPanel('audio') });
  if (subtitles && subtitles.length > 1) actions.push({ key: 'subtitle', icon: 'text', label: tx('Sous-titres', 'Subtitles'), hint: tx('sous-titres', 'subtitles'), accessibilityLabel: tx('Choisir les sous-titres', 'Choose the subtitles'), onPress: () => setPanel('subtitle') });
  if (nextEpisode) actions.push({ key: 'next', icon: 'play-skip-forward', label: tx('Épisode suivant', 'Next episode'), hint: tx('épisode suivant', 'next episode'), accessibilityLabel: tx(`Lire l’épisode suivant, ${nextEpisode.name}`, `Play next episode, ${nextEpisode.name}`), onPress: nextEpisode.onPress });

  const clear = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = null; }, []);
  const hide = useCallback(() => { clear(); setVisible(false); setInBar(false); setPanel(null); }, [clear]);
  const reveal = useCallback(() => {
    clear(); setVisible(true);
    if (!paused && !panel) timer.current = setTimeout(hide, VOD_CONTROLS_HIDE_MS);
  }, [clear, hide, panel, paused]);
  // Shown as the film starts, kept while it is paused or a list is open.
  useEffect(() => {
    const initial = setTimeout(reveal, 0);
    return () => { clearTimeout(initial); clear(); };
  }, [reveal, clear]);
  // Back first closes a list, then hides the bar; the next Back leaves the player.
  useEffect(() => {
    if (!visible || suppressed) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { if (panel) setPanel(null); else hide(); return true; });
    return () => subscription.remove();
  }, [hide, panel, suppressed, visible]);

  const options = panel === 'audio' ? audio ?? [] : panel === 'subtitle' ? subtitles ?? [] : [];
  const onBar = inBar && visible && actions.length > 0;
  const target = panel && visible ? 'list' : onBar ? 'bar' : 'picture';
  const barButton = actions.find((action) => action.key === lastButton)?.key ?? actions[0]?.key;
  useEffect(() => {
    if (!Platform.isTV || suppressed) return;
    // A button shown by this very press is not on screen yet: asked once it is drawn.
    const frame = requestAnimationFrame(() => focusOn(target === 'list' ? chosen.current : target === 'bar' && barButton ? buttons.current[barButton] : anchor.current));
    return () => cancelAnimationFrame(frame);
    // The button is read when the focus moves to the bar, not each time it moves along it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, suppressed]);

  useTVEventHandler((event) => {
    // Once per press, on release: Android TV reports only the release of arrows and media keys.
    if (!Platform.isTV || suppressed || event.eventKeyAction === 0) return;
    const type = event.eventType;
    if (type === 'playPause') { onTogglePause(); reveal(); return; }
    // In a list the arrows move along the tracks.
    if (target === 'list') return;
    if (type === 'fastForward' || (target === 'picture' && type === 'right')) { onSeek(VOD_SEEK_SECONDS); reveal(); return; }
    if (type === 'rewind' || (target === 'picture' && type === 'left')) { onSeek(-VOD_SEEK_SECONDS); reveal(); return; }
    if (type === 'down' && actions.length > 0) setInBar(true);
    if (type === 'up') setInBar(false);
    reveal();
  });

  const choose = (option: VodTrackOption) => { option.onSelect(); setPanel(null); };
  const progress = duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0;
  const keys = tx('OK : pause · ◀ ▶ : 10 s', 'OK: pause · ◀ ▶: 10 s');
  const hint = actions.length > 0 ? `${keys} · ▼ : ${actions.map((action) => action.hint).join(', ')}` : keys;
  const chosenIndex = Math.max(0, options.findIndex((option) => option.active));
  return <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
    {/* Holds the focus over the picture: OK on it pauses or plays. */}
    {!suppressed && <Pressable ref={anchor} testID="vod-remote-anchor" accessibilityRole="button" accessibilityLabel={paused ? tx('Reprendre la lecture', 'Resume playback') : tx('Mettre en pause', 'Pause playback')}
      hasTVPreferredFocus={target === 'picture'} onPress={() => { onTogglePause(); reveal(); }} style={StyleSheet.absoluteFill} />}
    {visible && !suppressed && <View pointerEvents="box-none" testID="vod-remote-bar" style={StyleSheet.absoluteFill}>
      <LinearGradient pointerEvents="none" colors={['transparent', 'rgba(0,0,0,0.88)']} locations={[0.55, 1]} style={StyleSheet.absoluteFill} />
      {panel && <TVFocusGuideView trapFocusDown trapFocusLeft trapFocusRight trapFocusUp style={styles.panel} testID="vod-track-list">
        <Text style={styles.panelTitle}>{panel === 'audio' ? tx('Langue audio', 'Audio language') : tx('Sous-titres', 'Subtitles')}</Text>
        <ScrollView contentContainerStyle={styles.panelList}>
          {options.map((option, index) => <Pressable key={option.key} ref={index === chosenIndex ? chosen : undefined} accessibilityRole="button" accessibilityLabel={option.label} accessibilityState={{ selected: option.active }}
            hasTVPreferredFocus={index === chosenIndex} onPress={() => choose(option)} style={({ focused }) => [styles.option, focused && styles.focused]}>
            {option.active ? <Ionicons color={colors.accent} name="checkmark" size={24} /> : <View style={styles.checkSpace} />}
            <Text numberOfLines={1} style={[styles.optionLabel, option.active && styles.optionActive]}>{option.label}</Text>
            {option.mark && <Text style={styles.mark}>{option.mark}</Text>}
          </Pressable>)}
        </ScrollView>
      </TVFocusGuideView>}
      <View pointerEvents="box-none" style={styles.bottom}>
        <View style={styles.heading}>
          <Ionicons color={colors.text} name={paused ? 'pause' : 'play'} size={30} />
          <Text numberOfLines={1} style={styles.title}>{title}</Text>
          {actions.map((action) => <Pressable key={action.key} ref={(view) => { buttons.current[action.key] = view; }} accessibilityRole="button" accessibilityLabel={action.accessibilityLabel}
            hasTVPreferredFocus={target === 'bar' && action.key === barButton} onFocus={() => { setLastButton(action.key); setInBar(true); }} onPress={action.onPress}
            style={({ focused }) => [styles.button, (focused || panel === action.key) && styles.focused]}>
            <Ionicons color={colors.text} name={action.icon} size={22} /><Text style={styles.buttonLabel}>{action.label}</Text>
          </Pressable>)}
        </View>
        <View style={styles.track}><View style={[styles.played, { width: `${progress * 100}%` }]} /></View>
        <View style={styles.times}>
          <Text style={styles.time}>{formatTime(position)}</Text>
          <Text numberOfLines={1} style={styles.hint}>{hint}</Text>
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
  times: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, justifyContent: 'space-between' },
  time: { color: colors.text, fontSize: textScale.label, fontVariant: ['tabular-nums'], fontWeight: '700' },
  hint: { color: colors.textMuted, flexShrink: 1, fontSize: textScale.meta },
  button: { alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.14)', borderColor: 'transparent', borderRadius: radii.pill, borderWidth: 2, flexDirection: 'row', gap: spacing.sm, minHeight: 52, paddingHorizontal: spacing.lg },
  focused: { backgroundColor: colors.accentSurface, borderColor: colors.focus },
  buttonLabel: { color: colors.text, fontSize: textScale.label, fontWeight: '800' },
  panel: { backgroundColor: 'rgba(16,16,20,0.94)', borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, bottom: 190, maxHeight: '58%', padding: spacing.md, position: 'absolute', right: spacing.xxl, width: 460 },
  panelTitle: { color: colors.textMuted, fontSize: textScale.meta, fontWeight: '800', marginBottom: spacing.sm, paddingHorizontal: spacing.sm, textTransform: 'uppercase' },
  panelList: { gap: spacing.xs },
  option: { alignItems: 'center', borderColor: 'transparent', borderRadius: radii.sm, borderWidth: 2, flexDirection: 'row', gap: spacing.sm, minHeight: 52, paddingHorizontal: spacing.sm },
  optionLabel: { color: colors.text, flex: 1, fontSize: textScale.label, fontWeight: '600' },
  optionActive: { fontWeight: '800' },
  checkSpace: { width: 24 },
  mark: { backgroundColor: colors.accent, borderRadius: radii.sm, color: '#111', fontSize: textScale.meta, fontWeight: '900', overflow: 'hidden', paddingHorizontal: spacing.xs },
});
