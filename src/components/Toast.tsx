import Ionicons from '@expo/vector-icons/Ionicons';
import { useContext, useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { colors, typography, radii } from '../theme/tokens';
import { Text } from './NexusText';

type Toast = { id: number; text: string };
type Host = (toast: Toast) => void;

/** How long a confirmation stays on screen. */
export const TOAST_MS = 2600;
// The hosts mounted, the latest last: an open sheet's host shows its confirmations above it.
const hosts: Host[] = [];
let sequence = 0;

/** Says in a few words that an action worked (« Ajouté à Mes favoris »), at the bottom of the screen. */
export function showToast(text: string) {
  hosts[hosts.length - 1]?.({ id: ++sequence, text });
  // VoiceOver has no live regions: say it.
  if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
}

/** Where confirmations appear: once for the app, and once in each sheet, which opens above the app. */
export function ToastHost() {
  const [toast, setToast] = useState<Toast | null>(null);
  const [opacity] = useState(() => new Animated.Value(0));
  const insets = useContext(SafeAreaInsetsContext);
  useEffect(() => {
    const host: Host = setToast;
    hosts.push(host);
    return () => { hosts.splice(hosts.lastIndexOf(host), 1); };
  }, []);
  useEffect(() => {
    if (!toast) return;
    Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: true }).start();
    const timer = setTimeout(() => Animated.timing(opacity, { toValue: 0, duration: 220, useNativeDriver: true })
      .start(({ finished }) => { if (finished) setToast((current) => current?.id === toast.id ? null : current); }), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast, opacity]);
  if (!toast) return null;
  return <Animated.View pointerEvents="none" style={[styles.host, { bottom: (insets?.bottom ?? 0) + (Platform.isTV ? 56 : 92), opacity }]}>
    <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.pill}>
      <Ionicons color={colors.accentStrong} name="checkmark-circle" size={Platform.isTV ? 26 : 20} />
      <Text style={styles.text}>{toast.text}</Text>
    </View>
  </Animated.View>;
}

const styles = StyleSheet.create({
  host: { alignItems: 'center', left: 0, position: 'absolute', right: 0 },
  pill: { alignItems: 'center', backgroundColor: colors.background, borderColor: colors.border, borderRadius: radii.pill, borderWidth: 1, flexDirection: 'row', gap: 10, maxWidth: '86%', paddingHorizontal: 22, paddingVertical: Platform.isTV ? 14 : 10 },
  text: { color: colors.text, flexShrink: 1, fontSize: Platform.isTV ? typography.tv.body : typography.mobile.label, fontWeight: '600' },
});
