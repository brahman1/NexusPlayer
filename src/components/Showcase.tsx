import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { Text } from './NexusText';

import { useI18n } from '../i18n';
import { colors, motion, radii, spacing, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import { ActionButton } from './NexusUI';

type Action = { label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void };
export type HeroSlide = {
  key: string; eyebrow: string; title: string; description?: string | null; meta?: (string | null | undefined)[];
  imageUrl?: string | null; progress?: number; primary: Action; secondary?: Action;
};

const ROTATION_MS = 8000;
const textScale = Platform.isTV ? typography.tv : typography.mobile;

/**
 * Full-width showcase of a few titles. It rotates on its own only while none of its buttons has
 * the focus, so a TV remote never sees the title change under the button it is about to press;
 * there, the arrows step through the titles instead.
 */
export function HeroCarousel({ slides, autoFocus = false }: { slides: HeroSlide[]; autoFocus?: boolean }) {
  const { tx } = useI18n();
  const { width } = useWindowDimensions();
  const compact = !Platform.isTV && width < 700;
  const [index, setIndex] = useState(0);
  const [focused, setFocused] = useState(0);
  const [fade] = useState(() => new Animated.Value(1));
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  const count = slides.length;
  const current = slides[Math.min(index, Math.max(0, count - 1))];
  useEffect(() => {
    if (count < 2 || focused > 0) return;
    const timer = setInterval(() => setIndex((value) => (value + 1) % count), ROTATION_MS);
    return () => clearInterval(timer);
  }, [count, focused]);
  useEffect(() => {
    fade.setValue(0.25);
    Animated.timing(fade, { duration: motion.screen, toValue: 1, useNativeDriver: true }).start();
  }, [current?.key, fade]);
  if (!current) return null;
  const step = (delta: number) => setIndex((value) => (value + delta + count) % count);
  const focus = { onBlur: () => setFocused((value) => Math.max(0, value - 1)), onFocus: () => setFocused((value) => value + 1) };
  const meta = (current.meta ?? []).filter((item): item is string => Boolean(item));
  return <View accessibilityLabel={tx(`À la une, ${index + 1} sur ${count}`, `Featured, ${index + 1} of ${count}`)} style={[styles.hero, compact && styles.heroCompact]}>
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: fade }]}>
      {current.imageUrl && !broken.has(current.imageUrl) ? <Image accessible={false} onError={() => setBroken((set) => new Set(set).add(current.imageUrl!))} contentFit="cover" source={{ uri: current.imageUrl }} style={StyleSheet.absoluteFill} /> : <LinearGradient colors={[colors.accentSurface, colors.accentSurface]} end={{ x: 1, y: 1 }} start={{ x: 0, y: 0 }} style={StyleSheet.absoluteFill} />}
    </Animated.View>
    {/* Text stays readable over any artwork: dark from the left (wide screens) and from the bottom. */}
    {!compact && <LinearGradient colors={['rgba(11,13,18,0.96)', 'rgba(11,13,18,0.78)', 'rgba(11,13,18,0.18)', 'rgba(11,13,18,0)']} end={{ x: 1, y: 0 }} locations={[0, 0.38, 0.7, 1]} pointerEvents="none" start={{ x: 0, y: 0 }} style={StyleSheet.absoluteFill} />}
    <LinearGradient colors={['rgba(11,13,18,0)', 'rgba(11,13,18,0.55)', colors.background]} locations={[0.35, 0.7, 1]} pointerEvents="none" style={StyleSheet.absoluteFill} />
    <Animated.View style={[styles.copy, compact && styles.copyCompact, { opacity: fade }]}>
      <Text style={styles.eyebrow}>{current.eyebrow}</Text>
      <Text numberOfLines={2} style={[styles.title, compact && styles.titleCompact]}>{current.title}</Text>
      {meta.length > 0 && <Text numberOfLines={1} style={styles.meta}>{meta.join('  ·  ')}</Text>}
      {!!current.description && <Text numberOfLines={compact ? 3 : 3} style={styles.description}>{current.description}</Text>}
      {current.progress !== undefined && current.progress > 0 && <View accessibilityLabel={tx(`Vu à ${Math.round(current.progress * 100)} %`, `${Math.round(current.progress * 100)}% watched`)} style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.min(100, Math.round(current.progress * 100))}%` }]} /></View>}
      <View style={styles.actions}>
        <ActionButton autoFocus={autoFocus} icon={current.primary.icon} label={current.primary.label} onPress={current.primary.onPress} {...focus} />
        {current.secondary && <ActionButton icon={current.secondary.icon} label={current.secondary.label} onPress={current.secondary.onPress} variant="secondary" {...focus} />}
      </View>
    </Animated.View>
    {/* Position in the showcase; on TV the arrows beside it are how the remote changes title. */}
    {count > 1 && <View style={[styles.pager, compact && styles.pagerCompact]}>
      {Platform.isTV && <ActionButton accessibilityLabel={tx('Titre précédent', 'Previous title')} icon="chevron-back" label="" onPress={() => step(-1)} style={styles.arrow} variant="secondary" {...focus} />}
      <View style={styles.dots}>{slides.map((slide, position) => <Pressable accessibilityLabel={tx(`Afficher ${slide.title}`, `Show ${slide.title}`)} accessibilityRole="button" accessibilityState={{ selected: position === index }} focusable={false} hitSlop={14} key={slide.key} onPress={() => setIndex(position)} style={[styles.dot, position === index && styles.dotActive]} />)}</View>
      {Platform.isTV && <ActionButton accessibilityLabel={tx('Titre suivant', 'Next title')} icon="chevron-forward" label="" onPress={() => step(1)} style={styles.arrow} variant="secondary" {...focus} />}
    </View>}
  </View>;
}

/** Landscape card (16:9) for titles in progress, with the part already watched. */
export function WideCard({ title, subtitle, imageUrl, badge, progress, onPress, focusKey }: { title: string; subtitle?: string | null; imageUrl: string | null; badge?: string | null; progress?: number; onPress: () => void; focusKey?: string }) {
  const { width } = useWindowDimensions();
  const [failed, setFailed] = useState(false);
  const cardWidth = Platform.isTV ? 360 : width < 420 ? 260 : 300;
  return <FocusableCard accessibilityLabel={[title, subtitle, badge].filter(Boolean).join(', ')} focusKey={focusKey ?? `wide:${title}:${subtitle ?? ''}`} onPress={onPress} style={[styles.wide, { width: cardWidth }]}>
    <View style={styles.wideArt}>
      {imageUrl && !failed ? <Image accessible={false} onError={() => setFailed(true)} contentFit="cover" source={{ uri: imageUrl }} style={StyleSheet.absoluteFill} /> : <View style={[StyleSheet.absoluteFill, styles.wideFallback]}><Ionicons color={colors.textMuted} name="film-outline" size={36} /></View>}
      <LinearGradient colors={['rgba(11,13,18,0)', 'rgba(11,13,18,0.92)']} locations={[0.4, 1]} pointerEvents="none" style={StyleSheet.absoluteFill} />
      {!!badge && <Text style={styles.wideBadge}>{badge}</Text>}
      <View style={styles.wideCopy}><Text numberOfLines={1} style={styles.wideTitle}>{title}</Text>{!!subtitle && <Text numberOfLines={1} style={styles.wideSubtitle}>{subtitle}</Text>}</View>
      {progress !== undefined && progress > 0 && <View style={styles.wideTrack}><View style={[styles.progressFill, { width: `${Math.min(100, Math.round(progress * 100))}%` }]} /></View>}
    </View>
  </FocusableCard>;
}

/** Entry to a streaming-platform collection found in the user's sources (name only, no brand artwork). */
export function PlatformTile({ name, count, onPress }: { name: string; count: number; onPress: () => void }) {
  const { tx } = useI18n();
  return <FocusableCard accessibilityLabel={tx(`${name}, ${count} titres`, `${name}, ${count} titles`)} accessibilityRole="button" onPress={onPress} style={styles.platform}>
    <LinearGradient colors={['rgba(255,178,62,0.14)', 'rgba(255,178,62,0)']} end={{ x: 1, y: 1 }} pointerEvents="none" start={{ x: 0, y: 0 }} style={StyleSheet.absoluteFill} />
    <Text numberOfLines={1} style={styles.platformName}>{name}</Text>
    <Text style={styles.platformCount}>{tx(`${count} titres`, `${count} titles`)}</Text>
  </FocusableCard>;
}

const styles = StyleSheet.create({
  hero: { backgroundColor: colors.surface, borderRadius: radii.lg, justifyContent: 'flex-end', minHeight: Platform.isTV ? 330 : 440, overflow: 'hidden' },
  heroCompact: { minHeight: 520 },
  copy: { gap: spacing.md, maxWidth: 760, padding: Platform.isTV ? spacing.xxl : spacing.xl, width: '62%' },
  copyCompact: { padding: spacing.lg, width: '100%' },
  eyebrow: { color: colors.accent, fontSize: 13, fontWeight: '900', letterSpacing: 2 },
  title: { color: colors.text, fontSize: textScale.display, fontWeight: '900', letterSpacing: -1.2, lineHeight: textScale.display * 1.1 },
  titleCompact: { fontSize: 30, lineHeight: 35 },
  meta: { color: colors.text, fontSize: textScale.meta + 1, fontWeight: '700', opacity: 0.86 },
  description: { color: colors.textMuted, fontSize: textScale.body, lineHeight: 24 },
  actions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  arrow: { justifyContent: 'center', minWidth: 56, paddingHorizontal: spacing.md },
  progressTrack: { backgroundColor: 'rgba(247,249,252,0.18)', borderRadius: radii.pill, height: 5, maxWidth: 320, overflow: 'hidden' },
  progressFill: { backgroundColor: colors.accent, height: '100%' },
  pager: { alignItems: 'center', bottom: Platform.isTV ? spacing.xxl : spacing.xl, flexDirection: 'row', gap: spacing.md, position: 'absolute', right: Platform.isTV ? spacing.xxl : spacing.xl },
  pagerCompact: { bottom: undefined, right: spacing.lg, top: spacing.lg },
  dots: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm },
  dot: { backgroundColor: 'rgba(247,249,252,0.35)', borderRadius: radii.pill, height: 8, width: 8 },
  dotActive: { backgroundColor: colors.text, width: 24 },
  wide: { padding: 0 },
  wideArt: { aspectRatio: 16 / 9, borderRadius: radii.md, justifyContent: 'flex-end', overflow: 'hidden', width: '100%' },
  wideFallback: { alignItems: 'center', backgroundColor: colors.surfaceRaised, justifyContent: 'center' },
  wideBadge: { backgroundColor: colors.accentSurface, borderColor: colors.accentDeep, borderRadius: radii.pill, borderWidth: 1, color: colors.accent, fontSize: 12, fontWeight: '900', left: spacing.sm, overflow: 'hidden', paddingHorizontal: spacing.sm, paddingVertical: 2, position: 'absolute', top: spacing.sm },
  wideCopy: { gap: 2, padding: spacing.md },
  wideTitle: { color: colors.text, fontSize: textScale.cardTitle, fontWeight: '900' },
  wideSubtitle: { color: colors.textMuted, fontSize: textScale.meta },
  wideTrack: { backgroundColor: 'rgba(247,249,252,0.18)', height: 4 },
  platform: { justifyContent: 'flex-end', minHeight: Platform.isTV ? 128 : 104, overflow: 'hidden', width: Platform.isTV ? 240 : 190 },
  platformName: { color: colors.text, fontSize: Platform.isTV ? 24 : 20, fontWeight: '900', letterSpacing: -0.4 },
  platformCount: { color: colors.textMuted, fontSize: textScale.meta, marginTop: 2 },
});
