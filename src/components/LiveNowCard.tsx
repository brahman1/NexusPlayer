import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { useI18n } from '../i18n';
import { airedShare, type LiveTile } from '../services/homeFeed';
import { colors, overlays, radii, spacing, typography } from '../theme/tokens';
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
export function LiveNowCard({ tile, width, now, onPress, onFocus, onLongPress, autoFocus, loading = false, showNext = false, versions }: {
  tile: LiveTile; width: number; now: number; onPress: () => void; onFocus?: () => void; onLongPress?: () => void;
  autoFocus?: boolean; loading?: boolean; showNext?: boolean;
  /** The channel's versions (`AR · FR · EN`), the one played first: a long press lists them all. */
  versions?: string[];
}) {
  const { language, tx } = useI18n();
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const { station, now: slot } = tile;
  const title = slot?.title ?? (loading ? ' ' : tx('Programme non communiqué', 'No programme information'));
  const next = showNext && tile.next ? tx(`Ensuite ${new Date(tile.next.startsAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })} · ${tile.next.title}`, `Next ${new Date(tile.next.startsAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })} · ${tile.next.title}`) : null;
  const time = slot ? slotTime(slot, language) : null;
  const logo = station.logoUrl && station.logoUrl !== failedLogo ? station.logoUrl : null;
  return <FocusableCard accessibilityLabel={[station.name, versions && versions.length > 1 && tx(`versions ${versions.join(', ')}`, `versions ${versions.join(', ')}`), station.isFavorite && tx('favori', 'favorite'), title, time, next].filter(Boolean).join(', ')} accessibilityRole="button" autoFocus={autoFocus} focusKey={`live:${station.id}`} onFocus={onFocus} onLongPress={onLongPress} onPress={onPress} style={[styles.card, { width }]}>
    <View style={[styles.art, { height: Math.round(width * 0.5) }]}>
      {logo ? <Image accessible={false} contentFit="contain" onError={() => setFailedLogo(logo)} source={{ uri: logo }} style={styles.logo} />
        : <Text numberOfLines={2} style={styles.name}>{station.name}</Text>}
      {/* A small dot and a quiet label: a red block on every card tired the eyes. */}
      <View style={styles.badge}><View style={styles.dot} /><Text style={styles.badgeText}>{tx('Direct', 'Live')}</Text></View>
      {station.isFavorite && <View testID="live-card-favorite" style={styles.favorite}><Ionicons name="heart" color={colors.accent} size={Platform.isTV ? 20 : 16} /></View>}
    </View>
    <View style={styles.body}>
      <Text numberOfLines={1} style={[styles.title, !slot && styles.unknown]}>{title}</Text>
      <Text numberOfLines={1} style={styles.meta}>{[station.name, time].filter(Boolean).join(' · ')}</Text>
      {versions && versions.length > 1 && <Text numberOfLines={1} style={styles.versions} testID="live-versions">{versions.join(' · ')}</Text>}
      {slot && <AiredBar share={airedShare(slot, now)} />}
      {next && <Text numberOfLines={1} style={styles.meta}>{next}</Text>}
    </View>
  </FocusableCard>;
}

/**
 * The same channel as a phone row: logo, name, then what is on and how much has aired. Eight to ten
 * rows fill an iPhone where the two-column cards showed four channels.
 */
export function LiveNowRow({ tile, now, onPress, onLongPress, loading = false, versions }: {
  tile: LiveTile; now: number; onPress: () => void; onLongPress?: () => void; loading?: boolean;
  /** The channel's versions (`AR · FR · EN`), the one played first: a long press lists them all. */
  versions?: string[];
}) {
  const { language, tx } = useI18n();
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const { station, now: slot } = tile;
  const programme = slot ? `${slotTime(slot, language)} · ${slot.title}` : loading ? ' ' : tx('Programme non communiqué', 'No programme information');
  const logo = station.logoUrl && station.logoUrl !== failedLogo ? station.logoUrl : null;
  return <FocusableCard accessibilityLabel={[station.name, versions && versions.length > 1 && tx(`versions ${versions.join(', ')}`, `versions ${versions.join(', ')}`), station.isFavorite && tx('favori', 'favorite'), slot?.title, slot && slotTime(slot, language)].filter(Boolean).join(', ')} accessibilityRole="button"
    focusKey={`live:${station.id}`} onLongPress={onLongPress} onPress={onPress} still style={rowStyles.row}>
    <View style={rowStyles.logoBox}>
      {logo ? <Image accessible={false} contentFit="contain" onError={() => setFailedLogo(logo)} source={{ uri: logo }} style={rowStyles.logo} />
        : <Text numberOfLines={1} style={rowStyles.initials}>{station.name.slice(0, 3).toUpperCase()}</Text>}
    </View>
    <View style={rowStyles.body}>
      <View style={rowStyles.nameLine}>
        <Text numberOfLines={1} style={rowStyles.name}>{station.name}</Text>
        {versions && versions.length > 1 && <Text numberOfLines={1} style={rowStyles.versions} testID="live-versions">{versions.join(' · ')}</Text>}
      </View>
      <Text numberOfLines={1} style={[rowStyles.programme, !slot && rowStyles.unknown]}>{programme}</Text>
      {slot && <AiredBar share={airedShare(slot, now)} style={rowStyles.bar} />}
    </View>
    {station.isFavorite && <Ionicons accessible={false} color={colors.accent} name="heart" size={16} testID="live-row-favorite" />}
  </FocusableCard>;
}

const rowStyles = StyleSheet.create({
  row: { alignItems: 'center', backgroundColor: 'transparent', borderRadius: radii.md, flexDirection: 'row', gap: spacing.md, minHeight: 68, paddingHorizontal: spacing.sm, paddingVertical: 8 },
  logoBox: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.sm, height: 48, justifyContent: 'center', width: 72 },
  logo: { height: 36, width: 60 },
  initials: { color: colors.text, fontSize: textScale.label, fontWeight: '700' },
  body: { flex: 1, gap: 3, minWidth: 0 },
  nameLine: { alignItems: 'baseline', flexDirection: 'row', gap: spacing.sm },
  name: { color: colors.text, flexShrink: 1, fontSize: textScale.cardTitle, fontWeight: '700' },
  versions: { color: colors.textMuted, flexShrink: 0, fontSize: textScale.meta, fontWeight: '600' },
  programme: { color: colors.textMuted, fontSize: textScale.meta },
  unknown: { fontStyle: 'italic' },
  bar: { height: 3, marginTop: 2 },
});

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, padding: 0 },
  art: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderTopLeftRadius: radii.md, borderTopRightRadius: radii.md, justifyContent: 'center', overflow: 'hidden', paddingHorizontal: spacing.lg },
  logo: { height: '58%', width: '70%' },
  name: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700', textAlign: 'center' },
  badge: { alignItems: 'center', backgroundColor: overlays.videoSoft, borderRadius: radii.sm, flexDirection: 'row', gap: 5, left: spacing.sm, paddingHorizontal: 6, paddingVertical: 2, position: 'absolute', top: spacing.sm },
  dot: { backgroundColor: colors.live, borderRadius: radii.xs, height: 7, width: 7 },
  badgeText: { color: colors.text, fontSize: textScale.badge, fontWeight: '700' },
  favorite: { backgroundColor: overlays.videoSoft, borderRadius: radii.sm, padding: 4, position: 'absolute', right: spacing.sm, top: spacing.sm },
  body: { gap: 6, padding: spacing.md, paddingTop: 12 },
  title: { color: colors.text, fontSize: textScale.cardTitle, fontWeight: '600' },
  unknown: { color: colors.textMuted, fontWeight: '500' },
  meta: { color: colors.textMuted, fontSize: textScale.meta },
  versions: { color: colors.textMuted, fontSize: textScale.meta, fontWeight: '600' },
  track: { backgroundColor: colors.border, borderRadius: radii.xs, height: 4, overflow: 'hidden' },
  fill: { backgroundColor: colors.accent, borderRadius: radii.xs, height: '100%' },
});
