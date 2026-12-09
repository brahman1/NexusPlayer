import type Ionicons from '@expo/vector-icons/Ionicons';
import { useScreenSize } from '../theme/screen';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';

import { useReducedMotion } from '../hooks/useReducedMotion';
import { useI18n } from '../i18n';
import { colors, overlays, motion, radii, spacing, typography } from '../theme/tokens';
import { AiredBar } from './LiveNowCard';
import { ActionButton } from './NexusUI';
import { Text } from './NexusText';

type Action = { label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void };

/** What the top of the home screen features: a programme on air, a title to resume or a film or series. */
export type HomeFeature = {
  key: string;
  /** A programme on air: the red EN DIRECT badge. */
  live?: boolean;
  /** Where it comes from: the channel and its theme, or the kind of title. */
  eyebrow: string;
  title: string;
  meta: string[];
  /** Aired or watched share, between 0 and 1. */
  progress?: number;
  /** What follows on the channel, or the synopsis. */
  note?: string | null;
  imageUrl?: string | null;
  logoUrl?: string | null;
  primary: Action;
  secondary?: Action;
};

const textScale = Platform.isTV ? typography.tv : typography.mobile;
// Fixed on TV: the rows under it must not move when the featured item changes. On a 540 dp high
// Android TV it leaves room for one row of the tallest cards (`Reprendre`, 203 dp), focused.
export const HERO_HEIGHT = Platform.isTV ? 280 : 380;

/**
 * The featured item: it changes only when the user moves to another card (never on a timer), with a
 * short cross-fade. Wide screens show the artwork sharp on the right over a blurred copy of itself,
 * with dark veils behind the text; phones show a card.
 */
/** `bleed` pulls the hero over its container padding; `inset` is the left margin of its text. */
export function HomeHero({ feature, autoFocus = false, bleed = 0, inset = bleed }: { feature: HomeFeature; autoFocus?: boolean; bleed?: number; inset?: number }) {
  const { tx } = useI18n();
  const { compact, shortHeight } = useScreenSize();
  const reduced = useReducedMotion();
  const [fade] = useState(() => new Animated.Value(1));
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const [aspect, setAspect] = useState<Record<string, number>>({});
  useEffect(() => {
    if (reduced) return;
    fade.setValue(0.3);
    Animated.timing(fade, { duration: motion.screen, toValue: 1, useNativeDriver: true }).start();
  }, [feature.key, fade, reduced]);
  const image = feature.imageUrl && !failed.has(feature.imageUrl) ? feature.imageUrl : null;
  const logo = !image && feature.logoUrl && !failed.has(feature.logoUrl) ? feature.logoUrl : null;
  const broken = (uri: string) => () => setFailed((set) => new Set(set).add(uri));
  const badge = feature.live ? <Text style={[styles.live, compact && styles.liveCompact]}>{tx('● EN DIRECT', '● LIVE')}</Text> : null;
  const actions = <View style={styles.actions}>
    <ActionButton autoFocus={autoFocus} icon={feature.primary.icon} label={feature.primary.label} onPress={feature.primary.onPress} style={compact && styles.primaryCompact} />
    {feature.secondary && <ActionButton icon={feature.secondary.icon} label={feature.secondary.label} onPress={feature.secondary.onPress} variant="secondary" />}
  </View>;

  if (compact) return <View accessibilityLabel={tx('À la une', 'Featured')} style={styles.card}>
    <View style={styles.cardArt}>
      {image ? <Image accessible={false} contentFit="cover" onError={broken(image)} source={{ uri: image }} style={StyleSheet.absoluteFill} />
        : logo ? <Image accessible={false} contentFit="contain" onError={broken(logo)} source={{ uri: logo }} style={styles.cardLogo} /> : null}
      {badge && <View style={styles.cardBadge}>{badge}</View>}
    </View>
    <Animated.View style={[styles.cardCopy, { opacity: fade }]}>
      <Text numberOfLines={1} style={styles.meta}>{[feature.eyebrow, ...feature.meta].join(' · ')}</Text>
      <Text numberOfLines={2} style={styles.titleCompact}>{feature.title}</Text>
      {feature.progress !== undefined && <AiredBar share={feature.progress} />}
      {actions}
    </Animated.View>
  </View>;

  const ratio = image ? aspect[image] ?? 2 / 3 : 16 / 9;
  // A phone on its side: the hero and its artwork shrink so the buttons show above the tab bar.
  const artHeight = Platform.isTV ? 220 : shortHeight ? 170 : 260;
  return <View accessibilityLabel={tx('À la une', 'Featured')} style={[styles.hero, shortHeight && styles.heroShort, { marginHorizontal: -bleed, marginTop: -bleed }]}>
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: fade }]}>
      {image ? <Image accessible={false} blurRadius={28} contentFit="cover" source={{ uri: image }} style={[StyleSheet.absoluteFill, styles.blurred]} />
        : <LinearGradient colors={[colors.surfaceHigh, colors.background]} end={{ x: 0, y: 1 }} start={{ x: 0, y: 0 }} style={StyleSheet.absoluteFill} />}
      {image ? <Image accessible={false} contentFit="cover" onError={broken(image)} onLoad={(event) => { const { width: w, height: h } = event.source; if (w > 0 && h > 0) setAspect((known) => ({ ...known, [image]: w / h })); }}
        source={{ uri: image }} style={[styles.art, { height: artHeight, width: Math.round(artHeight * Math.min(16 / 9, Math.max(0.5, ratio))) }]} />
        : logo ? <View style={[styles.art, styles.logoCard, { height: artHeight * 0.8, width: Math.round(artHeight * 0.8 * ratio) }]}><Image accessible={false} contentFit="contain" onError={broken(logo)} source={{ uri: logo }} style={styles.logo} /></View> : null}
    </Animated.View>
    {/* Text stays readable over any artwork: dark from the left and from the bottom. */}
    <LinearGradient colors={[colors.background, overlays.scrimMedium, overlays.clear]} end={{ x: 1, y: 0 }} locations={[0, 0.38, 0.75]} pointerEvents="none" start={{ x: 0, y: 0 }} style={StyleSheet.absoluteFill} />
    <LinearGradient colors={[overlays.clear, colors.background]} locations={[0.55, 1]} pointerEvents="none" style={StyleSheet.absoluteFill} />
    <Animated.View style={[styles.copy, { opacity: fade, paddingLeft: inset }]}>
      <View style={styles.eyebrowRow}>{badge}<Text numberOfLines={1} style={styles.eyebrow}>{feature.eyebrow}</Text></View>
      <Text numberOfLines={2} style={styles.title}>{feature.title}</Text>
      {(feature.meta.length > 0 || feature.progress !== undefined) && <View style={styles.metaRow}>
        {feature.meta.length > 0 && <Text numberOfLines={1} style={styles.meta}>{feature.meta.join('   ')}</Text>}
        {feature.progress !== undefined && <AiredBar share={feature.progress} style={styles.bar} />}
      </View>}
      {!!feature.note && <Text numberOfLines={Platform.isTV ? 1 : 2} style={styles.note}>{feature.note}</Text>}
      {actions}
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  hero: { justifyContent: 'flex-end', overflow: 'hidden', ...(Platform.isTV ? { height: HERO_HEIGHT } : { minHeight: HERO_HEIGHT }) },
  blurred: { opacity: 0.45 },
  heroShort: { minHeight: 0 },
  art: { borderRadius: radii.lg, position: 'absolute', right: spacing.xxl, top: spacing.xl },
  logoCard: { alignItems: 'center', backgroundColor: colors.surfaceRaised, justifyContent: 'center' },
  logo: { height: '60%', width: '70%' },
  // Narrow enough to stay clear of the artwork on the right.
  // Tighter on TV: a two-line title with its time and what follows keeps its badge off the top edge.
  copy: { gap: Platform.isTV ? 7 : 10, maxWidth: Platform.isTV ? 520 : 600, paddingBottom: Platform.isTV ? spacing.sm : spacing.md, paddingRight: spacing.xl, paddingTop: spacing.lg },
  eyebrowRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.md },
  live: { backgroundColor: colors.live, borderRadius: radii.sm, color: colors.onAccent, fontSize: textScale.badge, fontWeight: '700', letterSpacing: 0.7, overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 3 },
  liveCompact: { fontSize: textScale.badge },
  eyebrow: { color: colors.textMuted, flexShrink: 1, fontSize: textScale.label, fontWeight: '500' },
  title: { color: colors.text, fontSize: textScale.display, fontWeight: '700', letterSpacing: -0.8, lineHeight: Math.round(textScale.display * 1.08) },
  metaRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.md },
  meta: { color: colors.textMuted, flexShrink: 1, fontSize: textScale.label },
  bar: { width: 120 },
  note: { color: colors.text, opacity: 0.82, fontSize: textScale.body, lineHeight: 23 },
  actions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: 6 },
  primaryCompact: { flexGrow: 1, justifyContent: 'center' },
  card: { backgroundColor: colors.surface, borderRadius: radii.lg, overflow: 'hidden' },
  cardArt: { alignItems: 'center', backgroundColor: colors.surfaceRaised, height: 190, justifyContent: 'center' },
  cardLogo: { height: '50%', width: '60%' },
  cardBadge: { left: spacing.sm + 4, position: 'absolute', top: spacing.sm + 4 },
  cardCopy: { gap: spacing.sm, padding: spacing.md },
  titleCompact: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700', lineHeight: 25 },
});
