import { Image } from 'expo-image';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { useI18n } from '../i18n';
import { airingLabel } from '../services/airingTime';
import { airedShare } from '../services/homeFeed';
import type { MatchVersion, SportMatch } from '../services/sportEvents';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import { AiredBar } from './LiveNowCard';
import { Text } from './NexusText';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

/** A channel showing a match, its language first: `AR · beIN Sports 1`. */
export const matchVersionText = (version: MatchVersion) => [version.language?.toUpperCase(), version.channel].filter(Boolean).join(' · ');
/** The channels of a match on one line, the viewer's first: `FR · beIN Sports 1 | AR · beIN Sports 1 | + 3`. */
export function matchVersionsLine(versions: readonly MatchVersion[], shown = 2) {
  const written = versions.slice(0, shown).map(matchVersionText);
  return [...written, ...(versions.length > shown ? [`+ ${versions.length - shown}`] : [])].join(' | ');
}

/**
 * A match on air or coming tonight: the channel's logo, `EN DIRECT` or its start time, the two sides
 * on two lines, the competition, then the channels showing it in their languages. Pressing it opens the first.
 */
export function MatchCard({ match, width, now, onPress, onFocus }: { match: SportMatch; width: number; now: number; onPress: () => void; onFocus?: () => void }) {
  const { language, tx } = useI18n();
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const logo = match.station.logoUrl && match.station.logoUrl !== failedLogo ? match.station.logoUrl : null;
  const when = match.live ? tx('● Direct', '● Live') : airingLabel(match.startsAt, match.endsAt, now, language);
  const progress = match.live && match.endsAt ? airedShare({ startsAt: new Date(match.startsAt).toISOString(), endsAt: new Date(match.endsAt).toISOString() }, now) : null;
  const channels = matchVersionsLine(match.versions);
  return <FocusableCard accessibilityLabel={[match.title, match.live ? tx('en direct', 'live') : when, match.detail, channels].filter(Boolean).join(', ')} accessibilityRole="button"
    focusKey={`match:${match.key}`} onFocus={onFocus} onPress={onPress} style={[styles.card, { width }]}>
    <View style={[styles.art, { height: Math.round(width * 0.42) }]}>
      {logo ? <Image accessible={false} contentFit="contain" onError={() => setFailedLogo(logo)} source={{ uri: logo }} style={styles.logo} />
        : <Text numberOfLines={2} style={styles.channel}>{match.detail ?? match.station.name}</Text>}
      <Text style={[styles.badge, match.live ? styles.live : styles.later]}>{when}</Text>
    </View>
    <View style={styles.body}>
      <Text numberOfLines={2} style={styles.title}>{match.title}</Text>
      {match.detail && <Text numberOfLines={1} style={styles.meta}>{match.detail}</Text>}
      {channels ? <Text numberOfLines={1} style={styles.channels} testID="match-channels">{channels}</Text> : null}
      {progress !== null && <AiredBar share={progress} />}
    </View>
  </FocusableCard>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, padding: 0 },
  art: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderTopLeftRadius: radii.md, borderTopRightRadius: radii.md, justifyContent: 'center', overflow: 'hidden', paddingHorizontal: spacing.lg },
  logo: { height: '58%', width: '70%' },
  channel: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600', textAlign: 'center' },
  badge: { borderRadius: radii.sm, fontSize: textScale.badge, fontWeight: '700', left: spacing.sm, overflow: 'hidden', paddingHorizontal: 6, paddingVertical: 2, position: 'absolute', top: spacing.sm },
  // Live in red letters on the dark badge, never a red block.
  live: { backgroundColor: colors.background, color: colors.live },
  later: { backgroundColor: colors.background, color: colors.text },
  body: { gap: 6, padding: spacing.md, paddingTop: 12 },
  title: { color: colors.text, fontSize: textScale.cardTitle, fontWeight: '600', minHeight: Math.round(textScale.cardTitle * 2.6) },
  meta: { color: colors.textMuted, fontSize: textScale.meta },
  channels: { color: colors.text, fontSize: textScale.meta, fontWeight: '600' },
});
