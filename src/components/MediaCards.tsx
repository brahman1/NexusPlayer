import Ionicons from '@expo/vector-icons/Ionicons';
import { useScreenSize } from '../theme/screen';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { Text } from './NexusText';
import { colors, overlays, radii, spacing, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import type { Channel } from '../types/domain';
import { useI18n, directionalIconStyle } from '../i18n';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

export function ChannelTile({ channel, autoFocus = false, onPress }: { channel: Channel; autoFocus?: boolean; onPress: () => void }) {
  const { tx } = useI18n();
  const { narrow } = useScreenSize();
  const [failed, setFailed] = useState(false);
  const tileWidth = Platform.isTV ? 240 : narrow ? 184 : 220;
  return <FocusableCard autoFocus={autoFocus} focusKey={`channel:${channel.id}`} onPress={onPress} style={[styles.channel, { width: tileWidth }]}><View style={styles.logo}>{channel.logoUrl && !failed ? <Image onError={() => setFailed(true)} contentFit="contain" source={{ uri: channel.logoUrl }} style={styles.logoImage} /> : <Text style={styles.letter}>{channel.displayName.slice(0, 1).toUpperCase()}</Text>}</View><Text numberOfLines={2} style={styles.channelName}>{channel.displayName}</Text><View style={styles.liveRow}><View style={styles.liveDot} /><Text style={styles.meta}>{tx('EN DIRECT', 'LIVE')}</Text></View></FocusableCard>;
}

/** `caption={false}` drops the title under the artwork, for rows whose focused title is shown above them. */
export function MediaPoster({ title, imageUrl, meta, badge, onPress, onFocus, progress, width = 176, focusKey, caption = true, autoFocus = false }: { autoFocus?: boolean; title: string; imageUrl: string | null; meta?: string | null; badge?: string | null; onPress?: () => void; onFocus?: () => void; progress?: number; width?: number; focusKey?: string; caption?: boolean }) {
  const [failed, setFailed] = useState(false);
  return <FocusableCard accessibilityLabel={[title, badge, meta].filter(Boolean).join(', ')} autoFocus={autoFocus} focusKey={focusKey ?? `poster:${title}:${meta ?? ''}`} onFocus={onFocus} onPress={onPress} style={[styles.poster, { width }]}><View style={styles.posterArtwork}>{imageUrl && !failed ? <Image onError={() => setFailed(true)} contentFit="cover" source={{ uri: imageUrl }} style={styles.posterImage} /> : <View style={[styles.posterImage, styles.posterFallback]}><Ionicons color={colors.textMuted} name="film-outline" size={36} /></View>}{badge && <View style={styles.posterBadge}><Text numberOfLines={1} style={styles.posterBadgeText}>{badge}</Text></View>}</View>{progress !== undefined && <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.max(0, Math.min(1, progress)) * 100}%` }]} /></View>}{caption && <Text numberOfLines={2} style={styles.posterTitle}>{title}</Text>}{caption && meta && <Text numberOfLines={1} style={styles.posterMeta}>{meta}</Text>}</FocusableCard>;
}

/** The last card of a row: opens every title of the row. A card, so the remote reaches it at the end of the row. */
export function SeeAllCard({ label, detail, width = 176, onPress }: { label: string; detail?: string | null; width?: number; onPress: () => void }) {
  return <FocusableCard accessibilityLabel={[label, detail].filter(Boolean).join(', ')} accessibilityRole="button" onPress={onPress} style={[styles.poster, { width }]}>
    <View style={[styles.posterArtwork, styles.seeAll]}><Ionicons color={colors.accent} name="arrow-forward-circle-outline" size={40} style={directionalIconStyle('arrow-forward')} /><Text numberOfLines={2} style={styles.seeAllLabel}>{label}</Text>{detail && <Text numberOfLines={1} style={styles.posterMeta}>{detail}</Text>}</View>
  </FocusableCard>;
}

const styles = StyleSheet.create({
  seeAll: { alignItems: 'center', backgroundColor: colors.surfaceRaised, gap: spacing.sm, justifyContent: 'center', padding: spacing.md },
  seeAllLabel: { color: colors.text, fontSize: textScale.body, fontWeight: '700', textAlign: 'center' },
  channel: { minHeight: 168 }, logo: { alignItems: 'center', backgroundColor: colors.background, borderRadius: radii.md, height: 62, justifyContent: 'center', width: 88 }, logoImage: { height: 54, width: 80 }, letter: { color: colors.accentStrong, fontSize: textScale.pageTitle, fontWeight: '900' }, channelName: { color: colors.text, fontSize: textScale.body, fontWeight: '800', lineHeight: 21, marginTop: spacing.md, minHeight: 42 }, liveRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs, marginTop: spacing.sm }, liveDot: { backgroundColor: colors.danger, borderRadius: radii.xs, height: 7, width: 7 }, meta: { color: colors.textMuted, fontSize: textScale.badge, fontWeight: '800', letterSpacing: 1 },
  poster: { padding: spacing.sm }, posterArtwork: { aspectRatio: 0.72, borderRadius: radii.md, overflow: 'hidden', position: 'relative', width: '100%' }, posterImage: { backgroundColor: colors.background, height: '100%', width: '100%' }, posterFallback: { alignItems: 'center', justifyContent: 'center' }, posterBadge: { backgroundColor: overlays.scrimMedium, borderColor: colors.accentDeep, borderRadius: radii.pill, borderWidth: 1, left: spacing.sm, maxWidth: '82%', paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, position: 'absolute', top: spacing.sm }, posterBadgeText: { color: colors.accent, fontSize: textScale.badge, fontWeight: '900', letterSpacing: 0.7 }, progressTrack: { backgroundColor: colors.border, borderRadius: radii.xs, height: 5, marginTop: spacing.xs, overflow: 'hidden' }, progressFill: { backgroundColor: colors.accent, borderRadius: radii.xs, height: '100%' }, posterTitle: { color: colors.text, fontSize: textScale.body, fontWeight: '800', lineHeight: 20, marginTop: spacing.sm, minHeight: 40 }, posterMeta: { color: colors.textMuted, fontSize: textScale.meta, marginTop: spacing.xs },
});
