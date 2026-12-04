import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { Text } from './NexusText';
import { colors, radii, spacing } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import type { Channel } from '../types/domain';
import { useI18n } from '../i18n';

export function ChannelTile({ channel, autoFocus = false, onPress }: { channel: Channel; autoFocus?: boolean; onPress: () => void }) {
  const { tx } = useI18n();
  const { width } = useWindowDimensions();
  const [failed, setFailed] = useState(false);
  const tileWidth = Platform.isTV ? 240 : width < 420 ? 184 : 220;
  return <FocusableCard autoFocus={autoFocus} focusKey={`channel:${channel.id}`} onPress={onPress} style={[styles.channel, { width: tileWidth }]}><View style={styles.logo}>{channel.logoUrl && !failed ? <Image onError={() => setFailed(true)} contentFit="contain" source={{ uri: channel.logoUrl }} style={styles.logoImage} /> : <Text style={styles.letter}>{channel.displayName.slice(0, 1).toUpperCase()}</Text>}</View><Text numberOfLines={2} style={styles.channelName}>{channel.displayName}</Text><View style={styles.liveRow}><View style={styles.liveDot} /><Text style={styles.meta}>{tx('EN DIRECT', 'LIVE')}</Text></View></FocusableCard>;
}

export function MediaPoster({ title, imageUrl, meta, badge, onPress, onFocus, progress, width = 176, focusKey }: { title: string; imageUrl: string | null; meta?: string | null; badge?: string | null; onPress?: () => void; onFocus?: () => void; progress?: number; width?: number; focusKey?: string }) {
  const [failed, setFailed] = useState(false);
  return <FocusableCard accessibilityLabel={[title, badge, meta].filter(Boolean).join(', ')} focusKey={focusKey ?? `poster:${title}:${meta ?? ''}`} onFocus={onFocus} onPress={onPress} style={[styles.poster, { width }]}><View style={styles.posterArtwork}>{imageUrl && !failed ? <Image onError={() => setFailed(true)} contentFit="cover" source={{ uri: imageUrl }} style={styles.posterImage} /> : <View style={[styles.posterImage, styles.posterFallback]}><Ionicons color={colors.textMuted} name="film-outline" size={36} /></View>}{badge && <View style={styles.posterBadge}><Text numberOfLines={1} style={styles.posterBadgeText}>{badge}</Text></View>}</View>{progress !== undefined && <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.max(0, Math.min(1, progress)) * 100}%` }]} /></View>}<Text numberOfLines={2} style={styles.posterTitle}>{title}</Text>{meta && <Text numberOfLines={1} style={styles.posterMeta}>{meta}</Text>}</FocusableCard>;
}

const styles = StyleSheet.create({
  channel: { minHeight: 168 }, logo: { alignItems: 'center', backgroundColor: colors.background, borderRadius: radii.md, height: 62, justifyContent: 'center', width: 88 }, logoImage: { height: 54, width: 80 }, letter: { color: colors.accentStrong, fontSize: 24, fontWeight: '900' }, channelName: { color: colors.text, fontSize: 17, fontWeight: '800', lineHeight: 21, marginTop: spacing.md, minHeight: 42 }, liveRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs, marginTop: spacing.sm }, liveDot: { backgroundColor: colors.danger, borderRadius: 4, height: 7, width: 7 }, meta: { color: colors.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  poster: { padding: spacing.sm }, posterArtwork: { aspectRatio: 0.72, borderRadius: radii.md, overflow: 'hidden', position: 'relative', width: '100%' }, posterImage: { backgroundColor: colors.background, height: '100%', width: '100%' }, posterFallback: { alignItems: 'center', justifyContent: 'center' }, posterBadge: { backgroundColor: 'rgba(11,13,18,0.86)', borderColor: colors.accentDeep, borderRadius: radii.pill, borderWidth: 1, left: spacing.sm, maxWidth: '82%', paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, position: 'absolute', top: spacing.sm }, posterBadgeText: { color: colors.accent, fontSize: 10, fontWeight: '900', letterSpacing: 0.7 }, progressTrack: { backgroundColor: colors.border, borderRadius: 3, height: 5, marginTop: spacing.xs, overflow: 'hidden' }, progressFill: { backgroundColor: colors.accent, borderRadius: 3, height: '100%' }, posterTitle: { color: colors.text, fontSize: 16, fontWeight: '800', lineHeight: 20, marginTop: spacing.sm, minHeight: 40 }, posterMeta: { color: colors.textMuted, fontSize: 13, marginTop: spacing.xs },
});
