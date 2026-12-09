import Ionicons from '@expo/vector-icons/Ionicons';
import { useSwipeToZap } from './PlayerGestures';
import { useScreenSize, touchTarget } from '../theme/screen';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, BackHandler, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useTVEventHandler } from '../platform/tv';
import { Text } from './NexusText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { livePictureInPicture } from '../services/livePictureInPicture';
import { useI18n, directionalIconStyle } from '../i18n';
import { colors, overlays, typography, radii } from '../theme/tokens';
import { focusOn } from './tvFocus';
import { ActionSheet, type SheetAction } from './ui';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

type Props = {
  title: string; fullscreen: boolean; paused: boolean; muted: boolean; disabled?: boolean; blocked?: boolean; channelId: string;
  onFullscreen: () => void; onPause: () => void; onMute: () => void; onBack: () => void; onVersions: () => void;
  onPrevious: () => void; onNext: () => void;
  /** Another layer (the channel list) is open: the controls stay hidden and the remote is left to it. */
  suppressed?: boolean;
  /** The picture is behind live (it was paused): the live badge becomes a button back to live. */
  behindLive?: boolean; onLive?: () => void;
  /** Remote zapping while the controls are hidden: up and down change channel, left opens the list. */
  onZap?: (step: number) => void; onChannels?: () => void;
  /** A long press on OK while watching returns to the channel watched before, like a TV's recall key. */
  onRecall?: () => void;
  /** A digit key: channel numbers are typed like on a TV. */
  onDigit?: (digit: string) => void;
  /** Full screen hides the side panel and its heart: the controls carry it instead. */
  isFavorite?: boolean; onFavorite?: () => void;
  /** The language watched (`AR`) as a button: the other versions of the channel and of the match, without leaving. */
  languages?: { label: string; onPress: () => void };
};

/** Controls hide after this long without a key press. */
export const CONTROLS_HIDE_MS = 4_000;

export function LivePlayerChrome({ title, fullscreen, paused, muted, disabled, blocked, channelId, onFullscreen, onPause, onMute, onBack, onVersions, onPrevious, onNext, suppressed, behindLive, onLive, onZap, onChannels, onRecall, onDigit, isFavorite, onFavorite, languages }: Props) {
  const { tx } = useI18n();
  const insets = useSafeAreaInsets();
  const { narrow } = useScreenSize();
  // A small phone in full screen: the live badge keeps its dot only.
  const tightBar = narrow && fullscreen;
  // Phones keep five buttons at most on the picture (a swipe changes channel); the rest is in the « ⋯ » menu.
  const [menu, setMenu] = useState(false);
  const phone = !Platform.isTV;
  const swipe = useSwipeToZap(onZap, fullscreen && !Platform.isTV && !blocked && !suppressed);
  const [visible, setVisible] = useState(true);
  const [screenReader, setScreenReader] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touch = useRef<View>(null);
  // On a TV beside the panel (« Votre direct ») the controls stay: hidden, the button the viewer was on
  // would go with them, and each return would hand the focus back to Pause.
  const autoHide = !Platform.isTV || fullscreen;
  const clear = useCallback(() => { if (timer.current) clearTimeout(timer.current); }, []);
  const reveal = useCallback(() => {
    clear(); setVisible(true);
    if (autoHide && !paused && !screenReader && !blocked) timer.current = setTimeout(() => setVisible(false), CONTROLS_HIDE_MS);
  }, [autoHide, blocked, clear, paused, screenReader]);
  useEffect(() => {
    // Schedule the initial reveal/reset without setting state during the effect.
    const initial = setTimeout(reveal, 0);
    return () => { clearTimeout(initial); clear(); };
  }, [channelId, fullscreen, reveal, clear]);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((value) => { if (active) setScreenReader(value); });
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader);
    return () => { active = false; subscription.remove(); };
  }, []);
  // On TV, Back first hides the controls; the next Back leaves the player.
  const shown = visible && !suppressed;
  useEffect(() => {
    if (!Platform.isTV || !shown || blocked || !autoHide) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { clear(); setVisible(false); return true; });
    return () => subscription.remove();
  }, [autoHide, blocked, clear, shown]);
  // Controls gone, the picture takes the focus at once: a remote with nothing focused reaches no view,
  // and CH+ would do nothing until OK.
  const pictureFocused = Platform.isTV && !shown && !suppressed && !blocked;
  useEffect(() => {
    if (!pictureFocused) return;
    const frame = requestAnimationFrame(() => focusOn(touch.current));
    return () => cancelAnimationFrame(frame);
  }, [pictureFocused]);
  useTVEventHandler((event) => {
    // Act once per press, on release: Android TV only reports the release of the arrow and media
    // keys to JavaScript (eventKeyAction 1); tvOS sends no key action at all.
    if (!Platform.isTV || event.eventKeyAction === 0 || suppressed) return;
    const type = event.eventType;
    if (type === 'focus' || type === 'blur') return;
    if (type === 'playPause') { onPause(); reveal(); return; }
    // The remote's channel keys zap at any time, controls shown or not.
    if (onZap && (type === 'channelUp' || type === 'channelDown')) { onZap(type === 'channelUp' ? 1 : -1); return; }
    if (onDigit && /^\d$/.test(type)) { onDigit(type); return; }
    // A channel that fails keeps its controls on screen, but the remote can still zap away from it.
    if (visible && !blocked) return;
    if (fullscreen && onZap && (type === 'up' || type === 'down')) { onZap(type === 'up' ? 1 : -1); return; }
    if (fullscreen && onChannels && type === 'left') { onChannels(); return; }
    if (fullscreen && onRecall && type === 'longSelect') { onRecall(); return; }
    if (!visible) reveal();
  });
  const moreActions: SheetAction[] = [
    ...(onFavorite ? [{ key: 'favorite', icon: isFavorite ? 'heart' : 'heart-outline', label: isFavorite ? tx('Retirer des favoris', 'Remove favorite') : tx('Ajouter aux favoris', 'Add favorite'), onPress: onFavorite, selected: !!isFavorite } as SheetAction] : []),
    { key: 'versions', icon: 'language-outline', label: tx('Langues, sous-titres et qualité', 'Languages, subtitles and quality'), onPress: onVersions },
    { key: 'pip', icon: 'albums-outline', label: tx('Image dans l’image', 'Picture in Picture'), onPress: () => { void livePictureInPicture.start(); } },
    { key: 'mute', icon: muted ? 'volume-high-outline' : 'volume-mute-outline', label: muted ? tx('Activer le son', 'Unmute') : tx('Couper le son', 'Mute'), onPress: onMute },
  ];
  const action = (label: string, icon: keyof typeof Ionicons.glyphMap, onPress: () => void, primary = false, state?: { selected: boolean }) => <Pressable
    accessibilityRole="button" accessibilityLabel={label} accessibilityState={state && { selected: state.selected }} disabled={disabled && primary}
    hasTVPreferredFocus={Platform.isTV && primary}
    onFocus={reveal} onBlur={reveal}
    onPress={() => { onPress(); reveal(); }}
    style={({ focused, pressed }) => [styles.button, primary && styles.primary, focused && styles.focused, pressed && styles.pressed]}>
    <Ionicons name={icon} color={state?.selected ? colors.accent : colors.text} size={primary ? 27 : 22} style={directionalIconStyle(icon)} />
  </Pressable>;
  return <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
    {/* Beside the panel the remote moves between the buttons only: the picture behind them takes no focus. */}
    {/* Phones in full screen: a swipe across the picture changes channel. */}
    <Pressable ref={touch} testID="live-video-touch" focusable={autoHide} onTouchStart={swipe.onTouchStart} onTouchEnd={swipe.onTouchEnd} hasTVPreferredFocus={pictureFocused} pointerEvents={blocked ? 'none' : 'auto'} accessible={!visible} accessibilityRole="button" accessibilityLabel={tx('Afficher les commandes vidéo', 'Show video controls')} onPress={() => { if (swipe.swiped()) return; if (visible && !paused && !screenReader) { clear(); setVisible(false); } else reveal(); }} style={StyleSheet.absoluteFill} />
    {(shown || blocked && !suppressed) && <View pointerEvents="box-none" testID="live-video-controls" style={StyleSheet.absoluteFill}>
      <LinearGradient pointerEvents="none" colors={[overlays.video, 'transparent', 'transparent', overlays.videoStrong]} locations={[0, 0.36, 0.52, 1]} style={StyleSheet.absoluteFill} />
      {fullscreen && !blocked && <View pointerEvents="box-none" style={[styles.top, { paddingTop: Math.max(8, insets.top), paddingLeft: Math.max(12, insets.left), paddingRight: Math.max(12, insets.right) }]}>
        {action(Platform.isTV ? tx('Retour', 'Back') : tx('Quitter le plein écran', 'Exit full screen'), 'chevron-back', onBack)}<Text numberOfLines={1} style={styles.title}>{title}</Text>
      </View>}
      <View pointerEvents="box-none" style={[styles.bottom, { paddingBottom: fullscreen ? Math.max(10, insets.bottom) : 10, paddingLeft: fullscreen ? Math.max(12, insets.left) : 12, paddingRight: fullscreen ? Math.max(12, insets.right) : 12 }]}>
        <View style={styles.group}>{fullscreen && !narrow && !phone && action(tx('Chaîne précédente', 'Previous channel'), 'play-skip-back', onPrevious)}{action(paused ? tx('Reprendre la lecture', 'Resume playback') : tx('Mettre en pause', 'Pause playback'), paused ? 'play' : 'pause', onPause, true)}{fullscreen && !narrow && !phone && action(tx('Chaîne suivante', 'Next channel'), 'play-skip-forward', onNext)}{behindLive && onLive ? <Pressable accessibilityRole="button" accessibilityLabel={tx('Revenir au direct', 'Back to live')} onFocus={reveal} onPress={() => { onLive(); reveal(); }}
          style={({ focused }) => [styles.live, styles.liveButton, tightBar && styles.liveButtonTight, focused && styles.focused]}><View style={[styles.dot, styles.dotBehind]} />{!tightBar && <Text style={styles.liveText}>{tx('Direct', 'Live')}</Text>}</Pressable>
          : <View accessible={tightBar} accessibilityLabel={tx('Direct', 'Live')} style={styles.live}><View style={styles.dot} />{!tightBar && <Text style={styles.liveText}>{tx('Direct', 'Live')}</Text>}</View>}
          {languages && <Pressable accessibilityLabel={tx(`Langue : ${languages.label}. Autres versions`, `Language: ${languages.label}. Other versions`)} accessibilityRole="button" onBlur={reveal} onFocus={reveal}
            onPress={() => { languages.onPress(); reveal(); }} style={({ focused }) => [styles.live, styles.liveButton, focused && styles.focused]} testID="live-languages">
            <Ionicons color={colors.text} name="language-outline" size={18} /><Text style={styles.liveText}>{languages.label}</Text></Pressable>}</View>
        {phone ? <View style={styles.group}>{fullscreen && onChannels && action(tx('Liste des chaînes', 'Channel list'), 'list-outline', onChannels)}{action(tx('Plus d’options', 'More options'), 'ellipsis-horizontal', () => setMenu(true))}{action(fullscreen ? tx('Quitter le plein écran', 'Exit full screen') : tx('Plein écran', 'Full screen'), fullscreen ? 'contract-outline' : 'expand-outline', onFullscreen)}</View>
        : <View style={styles.group}>{fullscreen && onFavorite && action(isFavorite ? tx('Retirer des favoris', 'Remove favorite') : tx('Ajouter aux favoris', 'Add favorite'), isFavorite ? 'heart' : 'heart-outline', onFavorite, false, { selected: !!isFavorite })}{fullscreen && onChannels && action(tx('Liste des chaînes', 'Channel list'), 'list-outline', onChannels)}{action(muted ? tx('Activer le son', 'Unmute') : tx('Couper le son', 'Mute'), muted ? 'volume-mute-outline' : 'volume-high-outline', onMute)}{action(tx('Langues et qualités', 'Languages and qualities'), 'options-outline', onVersions)}{!Platform.isTV && action(tx('Image dans l’image', 'Picture in Picture'), 'albums-outline', () => { void livePictureInPicture.start(); })}{action(fullscreen ? tx('Quitter le plein écran', 'Exit full screen') : tx('Plein écran', 'Full screen'), fullscreen ? 'contract-outline' : 'expand-outline', onFullscreen)}</View>}
      </View>
    </View>}
    {phone && <ActionSheet actions={moreActions} onClose={() => setMenu(false)} title={title} visible={menu} />}
  </View>;
}

const styles = StyleSheet.create({
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 12 },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 4 },
  group: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  button: { width: touchTarget(44), height: touchTarget(44), alignItems: 'center', justifyContent: 'center', borderRadius: touchTarget(44) / 2, borderWidth: 2, borderColor: 'transparent' },
  primary: { backgroundColor: overlays.glass }, focused: { borderColor: colors.focus, backgroundColor: colors.accentSurface }, pressed: { opacity: 0.7 },
  live: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 4 }, liveButtonTight: { width: touchTarget(44), paddingHorizontal: 0, justifyContent: 'center' }, liveButton: { height: touchTarget(44), paddingHorizontal: 14, borderRadius: touchTarget(44) / 2, borderWidth: 2, borderColor: 'transparent', backgroundColor: overlays.glass }, dotBehind: { backgroundColor: colors.textMuted }, dot: { width: 6, height: 6, borderRadius: radii.xs, backgroundColor: colors.live },
  liveText: { color: colors.text, fontSize: textScale.badge, fontWeight: '700' }, title: { flex: 1, color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '800' },
});
