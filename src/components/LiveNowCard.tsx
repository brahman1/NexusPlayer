import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { useI18n } from '../i18n';
import { airedShare, type LiveTile } from '../services/homeFeed';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import { Text } from './NexusText';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

export function slotTime(slot: { startsAt: string; endsAt: string }, language: string) {
  const time = (value: string) => new Date(value).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
  return `${time(slot.startsAt)} – ${time(slot.endsAt)}`;
}

/** Progress of what is on air: amber over a dark track. */
export function AiredBar({ share, style }: { share: number; style?: object }) {
  return <View style={[styles.track, style]}><View style={[styles.fill, { width: `${Math.round(share * 100)}%` }]} /></View>;
}

/**
 * A channel on air: its logo (or name) on a neutral card, then the programme, its time and how much
 * of it has aired. Without guide data the card still names the channel and says so; while the guide
 * is being read (`loading`) it says nothing yet. `showNext` adds what follows.
 */
export function LiveNowCard({ tile, width, now, onPress, onFocus, onLongPress, autoFocus, loading = false, showNext = false }: {
  tile: LiveTile; width: number; now: number; onPress: () => void; onFocus?: () => void; onLongPress?: () => void;
  autoFocus?: boolean; loading?: boolean; showNext?: boolean;
}) {
  const { language, tx } = useI18n();
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const { station, now: slot } = tile;
  const title = slot?.title ?? (loading ? ' ' : tx('Programme non communiqué', 'No programme information'));
  const next = showNext && tile.next ? tx(`Ensuite ${new Date(tile.next.startsAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })} · ${tile.next.title}`, `Next ${new Date(tile.next.startsAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })} · ${tile.next.title}`) : null;
  const time = slot ? slotTime(slot, language) : null;
  const logo = station.logoUrl && station.logoUrl !== failedLogo ? station.logoUrl : null;
  return <FocusableCard accessibilityLabel={[station.name, station.isFavorite && tx('favori', 'favorite'), title, time, next].filter(Boolean).join(', ')} accessibilityRole="button" autoFocus={autoFocus} focusKey={`live:${station.id}`} onFocus={onFocus} onLongPress={onLongPress} onPress={onPress} style={[styles.card, { width }]}>
    <View style={[styles.art, { height: Math.round(width * 0.5) }]}>
      {logo ? <Image accessible={false} contentFit="contain" onError={() => setFailedLogo(logo)} source={{ uri: logo }} style={styles.logo} />
        : <Text numberOfLines={2} style={styles.name}>{station.name}</Text>}
      <Text style={styles.badge}>{tx('DIRECT', 'LIVE')}</Text>
      {station.isFavorite && <View testID="live-card-favorite" style={styles.favorite}><Ionicons name="heart" color={colors.accent} size={Platform.isTV ? 20 : 16} /></View>}
    </View>
    <View style={styles.body}>
      <Text numberOfLines={1} style={[styles.title, !slot && styles.unknown]}>{title}</Text>
      <Text numberOfLines={1} style={styles.meta}>{[station.name, time].filter(Boolean).join(' · ')}</Text>
      {slot && <AiredBar share={airedShare(slot, now)} />}
      {next && <Text numberOfLines={1} style={styles.meta}>{next}</Text>}
    </View>
  </FocusableCard>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, padding: 0 },
  art: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderTopLeftRadius: radii.md, borderTopRightRadius: radii.md, justifyContent: 'center', overflow: 'hidden', paddingHorizontal: spacing.lg },
  logo: { height: '58%', width: '70%' },
  name: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700', textAlign: 'center' },
  badge: { backgroundColor: colors.live, borderRadius: radii.sm, color: colors.onAccent, fontSize: textScale.badge, fontWeight: '700', left: spacing.sm, letterSpacing: 0.6, overflow: 'hidden', paddingHorizontal: 6, paddingVertical: 2, position: 'absolute', top: spacing.sm },
  favorite: { backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: radii.sm, padding: 4, position: 'absolute', right: spacing.sm, top: spacing.sm },
  body: { gap: 6, padding: spacing.md, paddingTop: 12 },
  title: { color: colors.text, fontSize: textScale.cardTitle, fontWeight: '600' },
  unknown: { color: colors.textMuted, fontWeight: '500' },
  meta: { color: colors.textMuted, fontSize: textScale.meta },
  track: { backgroundColor: colors.border, borderRadius: 3, height: 4, overflow: 'hidden' },
  fill: { backgroundColor: colors.accent, borderRadius: 3, height: '100%' },
});
