import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { FlatList, Platform, StyleSheet, View, type ViewToken } from 'react-native';

import { useStationGuide } from '../hooks/useStationGuide';
import { useI18n } from '../i18n';
import { guideNowNext, type StationGuide } from '../repositories/LiveProgrammeRepository';
import { airedShare } from '../services/homeFeed';
import type { LiveStation } from '../services/liveCatalog';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import { AiredBar, slotTime } from './LiveNowCard';
import { Text } from './NexusText';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

function Logo({ station, size }: { station: LiveStation; size: number }) {
  const [failed, setFailed] = useState(false);
  return <View style={[styles.logoBox, { height: size * 0.7, width: size }]}>
    {station.logoUrl && !failed ? <Image accessible={false} contentFit="contain" onError={() => setFailed(true)} source={{ uri: station.logoUrl }} style={styles.logo} />
      : <Text style={styles.logoText}>{station.name.slice(0, 3).toUpperCase()}</Text>}
  </View>;
}

/**
 * The banner shown when the channel changes: number in the list, logo, name, what is on and what
 * follows. It names the channel at once and adds the programme as soon as the guide is read.
 */
/** `recall` names the channel a long press on OK returns to, so the gesture can be found. */
export function LiveZapBanner({ station, position, total, recall }: { station: LiveStation; position: number; total: number; recall?: string }) {
  const { language, tx } = useI18n();
  const [guide, setGuide] = useState<{ id: string; value: StationGuide } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let active = true;
    const at = new Date();
    void guideNowNext([station], at, 1).then((found) => { if (active) { setNow(at.getTime()); setGuide({ id: station.id, value: found.get(station.id) ?? { now: null, next: null } }); } }).catch(() => undefined);
    return () => { active = false; };
  }, [station]);
  const known = guide?.id === station.id ? guide.value : null;
  const time = (value: string) => new Date(value).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
  return <View accessibilityLiveRegion="polite" pointerEvents="none" style={styles.banner}>
    {position > 0 && <View style={styles.position}><Text style={styles.number}>{String(position).padStart(2, '0')}</Text>{total > 1 && <Text style={styles.meta}>{`/ ${total}`}</Text>}</View>}
    <Logo size={Platform.isTV ? 96 : 72} station={station} />
    <View style={styles.bannerCopy}>
      <Text numberOfLines={1} style={styles.channel}>{station.name}</Text>
      <Text numberOfLines={1} style={styles.programme}>{known?.now?.title ?? (known ? tx('Programme non communiqué', 'No programme information') : ' ')}</Text>
      {known?.now && <View style={styles.progressRow}><Text style={styles.meta}>{slotTime(known.now, language)}</Text><AiredBar share={airedShare(known.now, now)} style={styles.bar} /></View>}
      {known?.next && <Text numberOfLines={1} style={styles.meta}>{tx(`Ensuite ${time(known.next.startsAt)} · ${known.next.title}`, `Next ${time(known.next.startsAt)} · ${known.next.title}`)}</Text>}
      {recall && Platform.isTV && <Text numberOfLines={1} style={styles.meta}>{tx(`Appui long sur OK : revenir à ${recall}`, `Hold OK: back to ${recall}`)}</Text>}
    </View>
  </View>;
}

/** The number typed on the remote, top right like a TV, with the channel it leads to. */
export function ChannelNumberEntry({ typed, station }: { typed: string; station?: LiveStation }) {
  const { tx } = useI18n();
  return <View accessibilityLiveRegion="polite" pointerEvents="none" style={styles.entry}>
    <Text style={styles.entryNumber}>{typed}</Text>
    <Text numberOfLines={1} style={styles.entryName}>{station?.name ?? tx('Aucune chaîne à ce numéro', 'No channel at this number')}</Text>
  </View>;
}

/** The channel list opened with Left while watching: the channels zapping goes through, with what is on. */
/** `numbers` gives each channel's number (TNT numbers in a French list); by default its place in the list. */
export function LiveChannelPanel({ title, stations, numbers, currentId, onPlay }: { title: string; stations: LiveStation[]; numbers?: number[]; currentId: string; onPlay: (station: LiveStation) => void }) {
  const { language, tx } = useI18n();
  const { guide, clock, want } = useStationGuide();
  const [onViewable] = useState(() => ({ viewableItems }: { viewableItems: ViewToken<LiveStation>[] }) => want(viewableItems.flatMap((token) => token.item ? [token.item] : [])));
  const start = Math.max(0, stations.findIndex((station) => station.id === currentId));
  return <View style={styles.panel}>
    <Text style={styles.panelTitle}>{title}</Text>
    <Text style={styles.meta}>{tx(`${stations.length} chaînes · Retour pour fermer`, `${stations.length} channels · Back to close`)}</Text>
    <FlatList data={stations} extraData={guide} getItemLayout={(_, index) => ({ index, length: 76, offset: 76 * index })} initialNumToRender={10} initialScrollIndex={Math.max(0, start - 2)}
      keyExtractor={(item) => item.id} onViewableItemsChanged={onViewable} viewabilityConfig={{ itemVisiblePercentThreshold: 10 }} windowSize={5}
      renderItem={({ item, index }) => {
        const slot = guide.get(item.id)?.now ?? null;
        const current = item.id === currentId;
        const number = numbers?.[index] ?? index + 1;
        return <FocusableCard accessibilityLabel={[`${number}`, item.name, slot?.title].filter(Boolean).join(', ')} accessibilityRole="button" autoFocus={current} focusedStyle={styles.itemFocused}
          onPress={() => onPlay(item)} still style={[styles.item, current && styles.itemCurrent]}>
          <Text style={styles.itemNumber}>{number}</Text>
          <Logo size={52} station={item} />
          <View style={styles.itemCopy}>
            <Text numberOfLines={1} style={[styles.itemName, current && styles.itemNameCurrent]}>{item.name}</Text>
            <Text numberOfLines={1} style={styles.meta}>{slot ? `${slotTime(slot, language)} · ${slot.title}` : guide.has(item.id) ? tx('Programme non communiqué', 'No programme information') : ' '}</Text>
            {slot && <AiredBar share={airedShare(slot, clock)} />}
          </View>
        </FocusableCard>;
      }} />
  </View>;
}

const styles = StyleSheet.create({
  banner: { alignItems: 'center', backgroundColor: 'rgba(11,13,18,0.92)', borderColor: colors.border, borderRadius: radii.lg, borderWidth: 1, bottom: 88, flexDirection: 'row', gap: spacing.md, left: spacing.xxl, maxWidth: 760, padding: spacing.md, position: 'absolute', right: spacing.xxl },
  position: { alignItems: 'center', minWidth: 56 },
  number: { color: colors.accent, fontSize: textScale.pageTitle, fontVariant: ['tabular-nums'], fontWeight: '700' },
  logoBox: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.md, justifyContent: 'center' },
  logo: { height: '78%', width: '80%' },
  logoText: { color: colors.text, fontSize: textScale.meta, fontWeight: '700' },
  bannerCopy: { flex: 1, gap: 4, minWidth: 0 },
  channel: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  programme: { color: colors.text, fontSize: textScale.body, fontWeight: '600' },
  progressRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.md },
  bar: { flex: 1, maxWidth: 220 },
  meta: { color: colors.textMuted, fontSize: textScale.meta },
  entry: { alignItems: 'flex-end', backgroundColor: 'rgba(11,13,18,0.92)', borderColor: colors.border, borderRadius: radii.lg, borderWidth: 1, gap: 2, maxWidth: 420, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, position: 'absolute', right: spacing.xxl, top: spacing.xxl },
  entryNumber: { color: colors.accent, fontSize: textScale.pageTitle * 1.6, fontVariant: ['tabular-nums'], fontWeight: '800' },
  entryName: { color: colors.text, fontSize: textScale.label, fontWeight: '600' },
  panel: { backgroundColor: 'rgba(11,13,18,0.96)', borderRightColor: colors.border, borderRightWidth: 1, bottom: 0, gap: spacing.xs, left: 0, paddingHorizontal: spacing.md, paddingTop: spacing.lg, position: 'absolute', top: 0, width: Platform.isTV ? 420 : 320 },
  panelTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  item: { alignItems: 'center', backgroundColor: 'transparent', flexDirection: 'row', gap: spacing.sm, height: 72, marginBottom: 4, paddingHorizontal: spacing.sm, paddingVertical: 0 },
  itemCurrent: { backgroundColor: colors.accentSurface },
  itemFocused: { backgroundColor: colors.surfaceRaised },
  itemNumber: { color: colors.textMuted, fontSize: textScale.meta, fontVariant: ['tabular-nums'], textAlign: 'right', width: 30 },
  itemCopy: { flex: 1, gap: 3, minWidth: 0 },
  itemName: { color: colors.text, fontSize: textScale.label, fontWeight: '600' },
  itemNameCurrent: { color: colors.accentStrong },
});
