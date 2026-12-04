import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, useTVEventHandler, useWindowDimensions, View } from 'react-native';
import { Text } from './NexusText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../i18n';
import { colors } from '../theme/tokens';

type Props = {
  title: string; fullscreen: boolean; paused: boolean; muted: boolean; disabled?: boolean; blocked?: boolean; channelId: string;
  onFullscreen: () => void; onPause: () => void; onMute: () => void; onBack: () => void; onVersions: () => void;
  onPrevious: () => void; onNext: () => void;
};

export function LivePlayerChrome({ title, fullscreen, paused, muted, disabled, blocked, channelId, onFullscreen, onPause, onMute, onBack, onVersions, onPrevious, onNext }: Props) {
  const { tx } = useI18n();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [visible, setVisible] = useState(true);
  const [screenReader, setScreenReader] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = useCallback(() => { if (timer.current) clearTimeout(timer.current); }, []);
  const reveal = useCallback(() => {
    clear(); setVisible(true);
    if (!paused && !screenReader && !blocked) timer.current = setTimeout(() => setVisible(false), 3_500);
  }, [blocked, clear, paused, screenReader]);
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
  useTVEventHandler((event) => {
    if (!Platform.isTV || event.eventKeyAction === 1) return;
    if (event.eventType === 'playPause') onPause();
    if (!visible || event.eventType === 'playPause') reveal();
  });
  const action = (label: string, icon: keyof typeof Ionicons.glyphMap, onPress: () => void, primary = false) => <Pressable
    accessibilityRole="button" accessibilityLabel={label} disabled={disabled && primary}
    hasTVPreferredFocus={Platform.isTV && primary}
    onFocus={reveal} onBlur={reveal}
    onPress={() => { onPress(); reveal(); }}
    style={({ focused, pressed }) => [styles.button, primary && styles.primary, focused && styles.focused, pressed && styles.pressed]}>
    <Ionicons name={icon} color={colors.text} size={primary ? 27 : 22} />
  </Pressable>;
  return <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
    <Pressable testID="live-video-touch" pointerEvents={blocked ? 'none' : 'auto'} accessible={!visible} accessibilityRole="button" accessibilityLabel={tx('Afficher les commandes vidéo', 'Show video controls')} onPress={() => { if (visible && !paused && !screenReader) { clear(); setVisible(false); } else reveal(); }} style={StyleSheet.absoluteFill} />
    {(visible || blocked) && <View pointerEvents="box-none" testID="live-video-controls" style={StyleSheet.absoluteFill}>
      <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0.76)', 'transparent', 'transparent', 'rgba(0,0,0,0.90)']} locations={[0, 0.36, 0.52, 1]} style={StyleSheet.absoluteFill} />
      {fullscreen && <View pointerEvents="box-none" style={[styles.top, { paddingTop: Math.max(8, insets.top), paddingLeft: Math.max(12, insets.left), paddingRight: Math.max(12, insets.right) }]}>
        {action(tx('Quitter le plein écran', 'Exit full screen'), 'chevron-back', onBack)}<Text numberOfLines={1} style={styles.title}>{title}</Text>
      </View>}
      <View pointerEvents="box-none" style={[styles.bottom, { paddingBottom: fullscreen ? Math.max(10, insets.bottom) : 10, paddingLeft: fullscreen ? Math.max(12, insets.left) : 12, paddingRight: fullscreen ? Math.max(12, insets.right) : 12 }]}>
        <View style={styles.group}>{fullscreen && width >= 440 && action(tx('Chaîne précédente', 'Previous channel'), 'play-skip-back', onPrevious)}{action(paused ? tx('Reprendre la lecture', 'Resume playback') : tx('Mettre en pause', 'Pause playback'), paused ? 'play' : 'pause', onPause, true)}{fullscreen && width >= 440 && action(tx('Chaîne suivante', 'Next channel'), 'play-skip-forward', onNext)}<View style={styles.live}><View style={styles.dot} /><Text style={styles.liveText}>{tx('DIRECT', 'LIVE')}</Text></View></View>
        <View style={styles.group}>{action(muted ? tx('Activer le son', 'Unmute') : tx('Couper le son', 'Mute'), muted ? 'volume-mute-outline' : 'volume-high-outline', onMute)}{action(tx('Langues et qualités', 'Languages and qualities'), 'options-outline', onVersions)}{action(fullscreen ? tx('Quitter le plein écran', 'Exit full screen') : tx('Plein écran', 'Full screen'), fullscreen ? 'contract-outline' : 'expand-outline', onFullscreen)}</View>
      </View>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 12 },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 4 },
  group: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, borderWidth: 2, borderColor: 'transparent' },
  primary: { backgroundColor: 'rgba(255,255,255,0.14)' }, focused: { borderColor: colors.focus, backgroundColor: colors.accentSurface }, pressed: { opacity: 0.7 },
  live: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 4 }, dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.live },
  liveText: { color: colors.text, fontSize: 10, fontWeight: '900', letterSpacing: 1 }, title: { flex: 1, color: colors.text, fontSize: 18, fontWeight: '800' },
});
