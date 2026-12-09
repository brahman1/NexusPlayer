import Ionicons from '@expo/vector-icons/Ionicons';
import { type Href, usePathname, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { BackHandler, Platform, StyleSheet, View } from 'react-native';
import { TVFocusGuideView } from '../platform/tv';
import Animated, { Easing, useAnimatedStyle, withTiming } from 'react-native-reanimated';

import { useReducedMotion } from '../hooks/useReducedMotion';
import { useRailLayout } from '../hooks/useRailLayout';
import { useI18n } from '../i18n';
import { colors, overlays, layout, motion, radii, spacing, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import { Text } from './NexusText';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

type Destination = { french: string; english: string; icon: keyof typeof Ionicons.glyphMap; href: string; paths: RegExp };

// The rail's destinations, top to bottom. `paths` are the screens each one stays lit on.
const MAIN: Destination[] = [
  { french: 'Recherche', english: 'Search', icon: 'search-outline', href: '/(tabs)/search', paths: /^\/search/ },
  { french: 'Accueil', english: 'Home', icon: 'home-outline', href: '/(tabs)', paths: /^\/(index)?$/ },
  { french: 'TV en direct', english: 'Live TV', icon: 'tv-outline', href: '/(tabs)/live', paths: /^\/(live|guide|player|playlist)/ },
  { french: 'Films', english: 'Movies', icon: 'film-outline', href: '/(tabs)/movies', paths: /^\/(movies|media\/movie|watch\/movie)/ },
  { french: 'Séries', english: 'Series', icon: 'albums-outline', href: '/(tabs)/series', paths: /^\/(series|media\/series|watch\/episode)/ },
  { french: 'Ma liste', english: 'My list', icon: 'bookmark-outline', href: '/(tabs)/my-list', paths: /^\/my-list/ },
];
const BOTTOM: Destination[] = [
  { french: 'Mon espace', english: 'My space', icon: 'person-circle-outline', href: '/(tabs)/more', paths: /^\/(more|settings|content-preferences|account|legal|explore)/ },
  { french: 'Sources', english: 'Sources', icon: 'server-outline', href: '/(tabs)/library', paths: /^\/(library|add-playlist)/ },
];
export const RAIL_DESTINATIONS = [...MAIN, ...BOTTOM];

export function isActiveDestination(destination: Destination, pathname: string) {
  return destination.paths.test(pathname);
}

const easing = Easing.bezier(...motion.easing);

/**
 * The side rail of TVs and landscape tablets: icons only, opening over the content with their names
 * while the remote is in it. It keeps its place in the layout, so opening it never moves the screen.
 * On the home screen, Back first brings the focus to the rail, then leaves the app.
 */
export function NexusSidebar() {
  const router = useRouter();
  const pathname = usePathname();
  const [screen] = useState(pathname);
  const rail = useRailLayout();
  const reduced = useReducedMotion();
  const { tx } = useI18n();
  const [open, setOpen] = useState(false);
  const [summon, setSummon] = useState(false);

  useEffect(() => {
    if (!Platform.isTV || screen !== '/') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (pathname !== '/' || open) return false;
      setSummon(true);
      return true;
    });
    return () => subscription.remove();
  }, [open, pathname, screen]);

  const width = useAnimatedStyle(() => {
    const target = open ? layout.tvSidebarExpanded : layout.tvSidebarCollapsed;
    return { width: reduced ? target : withTiming(target, { duration: motion.panel, easing }) };
  }, [open, reduced]);

  if (!rail) return null;

  const item = (destination: Destination) => {
    const label = tx(destination.french, destination.english);
    const active = isActiveDestination(destination, pathname);
    return (
      <FocusableCard
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        autoFocus={summon && active}
        focusedStyle={styles.itemFocused}
        key={destination.href}
        onPress={() => router.navigate(destination.href as Href)}
        still
        style={[styles.item, active && styles.active]}
      >
        <Ionicons color={active ? colors.accent : colors.textMuted} name={destination.icon} size={26} />
        {open && <Text numberOfLines={1} style={[styles.label, active && styles.activeLabel]}>{label}</Text>}
      </FocusableCard>
    );
  };

  return (
    <View style={styles.slot}>
      <Animated.View accessibilityLabel={tx('Navigation principale', 'Main navigation')} style={[styles.rail, open && styles.railOpen, width]}>
        <View style={styles.brand}><Ionicons color={colors.onAccent} name="play" size={24} /></View>
        <TVFocusGuideView
          autoFocus
          onFocusEnter={() => setOpen(true)}
          onFocusLeave={() => { setOpen(false); setSummon(false); }}
          style={styles.items}
        >
          {MAIN.map(item)}
          <View style={styles.spacer} />
          {BOTTOM.map(item)}
        </TVFocusGuideView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { width: layout.tvSidebarCollapsed, zIndex: 20 },
  rail: { backgroundColor: colors.background, bottom: 0, left: 0, overflow: 'hidden', paddingHorizontal: spacing.sm, paddingVertical: layout.tvSafeAreaVertical, position: 'absolute', top: 0 },
  railOpen: { backgroundColor: colors.surface, boxShadow: `8px 0 32px ${overlays.videoSoft}` },
  brand: { alignItems: 'center', backgroundColor: colors.accent, borderRadius: radii.md, height: 40, justifyContent: 'center', marginBottom: spacing.lg, marginLeft: 8, width: 40 },
  items: { flex: 1, gap: spacing.xs },
  spacer: { flex: 1 },
  item: { alignItems: 'center', backgroundColor: 'transparent', flexDirection: 'row', gap: spacing.md, height: 52, paddingHorizontal: 10, paddingVertical: 0 },
  itemFocused: { backgroundColor: colors.surfaceRaised },
  active: { backgroundColor: colors.accentSurface },
  label: { color: colors.textMuted, flexShrink: 1, fontSize: textScale.body, fontWeight: '600' },
  activeLabel: { color: colors.text },
});
