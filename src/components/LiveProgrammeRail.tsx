import { FlatList, Platform, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';
import { useI18n } from '../i18n';
import type { LiveProgrammeCard } from '../repositories/LiveProgrammeRepository';
import { colors, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import { LiveLogo } from './LiveCatalogUI';
import { SectionTitle } from './NexusUI';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

export function LiveProgrammeRail({ cards, width, onPlay }: { cards: LiveProgrammeCard[]; width: number; onPlay: (card: LiveProgrammeCard) => void }) {
  const { language, tx } = useI18n();
  if (!cards.length) return null;
  return <View style={styles.section}><SectionTitle>{tx('À regarder maintenant', 'On now for you')}</SectionTitle><FlatList horizontal data={cards} keyExtractor={(card) => card.stationId} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} renderItem={({ item }) => <FocusableCard accessibilityRole="button" accessibilityLabel={`${tx('Regarder', 'Watch')} ${item.title}, ${item.channelName}`} style={[styles.card, { width }]} onPress={() => onPlay(item)}><View style={styles.heading}><LiveLogo name={item.channelName} uri={item.logoUrl} /><Text style={styles.live}>{tx('● DIRECT', '● LIVE')}</Text></View><Text style={styles.title} numberOfLines={2}>{item.title}</Text><Text style={styles.detail} numberOfLines={1}>{item.channelName}</Text><Text style={styles.detail}>{new Date(item.startsAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })} – {new Date(item.endsAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}</Text></FocusableCard>} /></View>;
}
const styles = StyleSheet.create({ section: { gap: 12 }, row: { gap: 12, padding: 3 }, card: { minHeight: 190, padding: 16, gap: 10, backgroundColor: colors.surfaceRaised }, heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }, title: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '800' }, detail: { color: colors.textMuted, fontSize: textScale.meta }, live: { color: colors.live, fontSize: textScale.badge, fontWeight: '900', flexShrink: 1 } });
