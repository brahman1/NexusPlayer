import { useCallback, useEffect, useRef, useState } from 'react';
import { I18nManager, Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './NexusText';
import { useI18n } from '../i18n';
import { colors, overlays, typography, radii } from '../theme/tokens';

/** Two taps closer than this make a double tap. */
export const DOUBLE_TAP_MS = 280;
/** Each further tap on the same side within this long adds another jump. */
const KEEP_SEEKING_MS = 700;
export const SEEK_STEP_SECONDS = 10;

/** Which third of the picture a tap fell in: the left goes back, the right goes forward. */
export function tapSide(x: number, width: number): 'back' | 'forward' | null {
  if (width <= 0) return null;
  if (x < width / 3) return 'back';
  if (x > (width * 2) / 3) return 'forward';
  return null;
}

/**
 * The channel step of a swipe across the picture, or 0 when it is not one: a quick, mostly horizontal
 * stroke of at least 60 dp. Swiping toward the start of the reading direction brings the next channel,
 * like turning a page.
 */
export function swipeStep(dx: number, dy: number, ms: number, rtl = I18nManager.isRTL): -1 | 0 | 1 {
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 2 || ms > 700) return 0;
  const towardStart = rtl ? dx > 0 : dx < 0;
  return towardStart ? 1 : -1;
}

/** Touch handlers for a picture that changes channel when swiped; `swiped()` tells the tap that follows to do nothing. */
export function useSwipeToZap(onZap: ((step: number) => void) | undefined, enabled: boolean) {
  const start = useRef<{ x: number; y: number; at: number } | null>(null);
  const consumed = useRef(false);
  const onTouchStart = useCallback((event: GestureResponderEvent) => {
    consumed.current = false;
    start.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY, at: Date.now() };
  }, []);
  const onTouchEnd = useCallback((event: GestureResponderEvent) => {
    const from = start.current;
    start.current = null;
    if (!from || !enabled || !onZap) return;
    const step = swipeStep(event.nativeEvent.pageX - from.x, event.nativeEvent.pageY - from.y, Date.now() - from.at);
    if (!step) return;
    consumed.current = true;
    onZap(step);
  }, [enabled, onZap]);
  const swiped = useCallback(() => { const value = consumed.current; consumed.current = false; return value; }, []);
  return { onTouchStart, onTouchEnd, swiped };
}

type DoubleTapProps = {
  /** A single tap, once it is clear no second one follows. */
  onTap: () => void;
  onSeek: (seconds: number) => void;
  /** When false (a stream that cannot seek), taps stay single taps. */
  seekable: boolean;
  accessibilityLabel: string;
};

/**
 * Covers the picture on phones: a tap shows or hides the controls; a double tap on the left or right
 * third goes back or forward 10 seconds, and every further tap there adds 10 more, as in common video apps.
 */
export function DoubleTapSeekLayer({ onTap, onSeek, seekable, accessibilityLabel }: DoubleTapProps) {
  const { tx } = useI18n();
  const width = useRef(0);
  const last = useRef<{ at: number; side: 'back' | 'forward' | null } | null>(null);
  const seeking = useRef<{ side: 'back' | 'forward'; at: number } | null>(null);
  const pendingTap = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideBubble = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [bubble, setBubble] = useState<{ side: 'back' | 'forward'; seconds: number } | null>(null);
  useEffect(() => () => {
    if (pendingTap.current) clearTimeout(pendingTap.current);
    if (hideBubble.current) clearTimeout(hideBubble.current);
  }, []);

  const jump = (side: 'back' | 'forward', now: number, total: number) => {
    seeking.current = { side, at: now };
    onSeek(side === 'back' ? -SEEK_STEP_SECONDS : SEEK_STEP_SECONDS);
    setBubble({ side, seconds: total });
    if (hideBubble.current) clearTimeout(hideBubble.current);
    hideBubble.current = setTimeout(() => { setBubble(null); seeking.current = null; }, KEEP_SEEKING_MS);
  };

  const press = (event: GestureResponderEvent) => {
    const now = Date.now();
    const side = seekable ? tapSide(event.nativeEvent.locationX, width.current) : null;
    // Already jumping on this side: each tap adds another 10 seconds at once.
    if (side && seeking.current?.side === side && now - seeking.current.at < KEEP_SEEKING_MS) {
      jump(side, now, (bubble?.side === side ? bubble.seconds : 0) + SEEK_STEP_SECONDS);
      return;
    }
    const previous = last.current;
    if (side && previous && previous.side === side && now - previous.at < DOUBLE_TAP_MS) {
      if (pendingTap.current) clearTimeout(pendingTap.current);
      pendingTap.current = null;
      last.current = null;
      jump(side, now, SEEK_STEP_SECONDS);
      return;
    }
    last.current = { at: now, side };
    if (pendingTap.current) clearTimeout(pendingTap.current);
    // In the middle third, or when nothing can seek, a tap needs no wait.
    if (!side) { pendingTap.current = null; onTap(); return; }
    pendingTap.current = setTimeout(() => { pendingTap.current = null; onTap(); }, DOUBLE_TAP_MS);
  };

  return <View style={StyleSheet.absoluteFill} onLayout={(event) => { width.current = event.nativeEvent.layout.width; }}>
    <Pressable testID="double-tap-seek" accessibilityRole="button" accessibilityLabel={accessibilityLabel}
      accessibilityHint={seekable ? tx('Touchez deux fois à gauche ou à droite pour reculer ou avancer de 10 secondes.', 'Double-tap left or right to go back or forward 10 seconds.') : undefined}
      onPress={press} style={StyleSheet.absoluteFill} />
    {bubble && <View pointerEvents="none" style={[styles.bubble, bubble.side === 'back' ? styles.bubbleBack : styles.bubbleForward]}>
      <Ionicons name={bubble.side === 'back' ? 'play-back' : 'play-forward'} size={26} color={colors.text} />
      <Text style={styles.bubbleText}>{bubble.side === 'back' ? `−${bubble.seconds} s` : `+${bubble.seconds} s`}</Text>
    </View>}
  </View>;
}

const PHYSICALLY_SWAPPED = I18nManager.isRTL && I18nManager.doLeftAndRightSwapInRTL;

const styles = StyleSheet.create({
  bubble: { position: 'absolute', top: '50%', marginTop: -40, width: 96, height: 80, borderRadius: radii.pill, backgroundColor: overlays.videoSoft, alignItems: 'center', justifyContent: 'center', gap: 2 },
  // Physical sides, like the thirds of the picture that were tapped (React Native swaps left and right in RTL).
  bubbleBack: PHYSICALLY_SWAPPED ? { right: '10%' } : { left: '10%' },
  bubbleForward: PHYSICALLY_SWAPPED ? { left: '10%' } : { right: '10%' },
  bubbleText: { color: colors.text, fontSize: typography.mobile.label, fontWeight: '800', fontVariant: ['tabular-nums'] },
});
