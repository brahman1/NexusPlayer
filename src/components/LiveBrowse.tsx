import { Image } from 'expo-image';
import { useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';

import { useI18n } from '../i18n';
import type { GuideSlot } from '../repositories/LiveProgrammeRepository';
import { localizedCountryName } from '../services/channelPresentation';
import { contentThemeLabel, type ContentThemeId } from '../services/contentTaxonomy';
import type { LiveFilters, LiveStation } from '../services/liveCatalog';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import { FilterChip } from './NexusUI';
import { Segmented } from './ui';
import { Text } from './NexusText';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

export type LiveMode = 'now' | 'tonight' | 'guide';

/**
 * The three ways to look at live TV: what is on now, tonight's programmes, the full guide. The same
 * Segmented as every other view switch (phones show it under their bar; TVs and tablets beside the title).
 */
export function LiveModeSwitch({ mode, onChange }: { mode: LiveMode; onChange: (mode: LiveMode) => void; compact?: boolean }) {
  const { tx } = useI18n();
  return <Segmented onChange={onChange} options={[{ key: 'now', label: tx('Maintenant', 'Now') }, { key: 'tonight', label: tx('Ce soir', 'Tonight') }, { key: 'guide', label: tx('Guide', 'Guide') }]} testID="live-mode" value={mode} />;
}

const QUICK_THEMES: ContentThemeId[] = ['sports', 'news', 'cinema', 'kids', 'documentary', 'entertainment'];

/**
 * One tap filters: favorites, the viewer's countries (`myCountries`, when chosen) and the main themes, then
 * the country list and every other filter.
 */
export function LiveQuickFilters({ filters, onChange, onCountries, onMore, onMatches, myCountries = [], compact = false }: { filters: LiveFilters; onChange: (filters: LiveFilters) => void; onCountries: () => void; onMore: () => void; onMatches?: () => void; myCountries?: string[]; compact?: boolean }) {
  const { language, tx } = useI18n();
  const plain = !filters.favorites && !filters.theme && !filters.countries?.length;
  return <ScrollView horizontal contentContainerStyle={styles.chips} showsHorizontalScrollIndicator={false} style={styles.chipRow}>
    <FilterChip active={plain} label={tx('Toutes', 'All')} onPress={() => onChange({ ...filters, favorites: undefined, theme: undefined, countries: undefined })} />
    <FilterChip active={Boolean(filters.favorites)} label={tx('Favoris', 'Favorites')} onPress={() => onChange({ ...filters, favorites: filters.favorites ? undefined : true })} />
    {myCountries.length > 0 && <FilterChip active={Boolean(filters.countries?.length)} label={myCountries.length === 1 ? localizedCountryName(myCountries[0]!, language) : tx('Mes pays', 'My countries')} onPress={() => onChange({ ...filters, countries: filters.countries?.length ? undefined : myCountries })} />}
    {/* A phone keeps three themes and one « Filtres » chip: countries and the rest are in the sheet. */}
    {/* « Matchs du jour »: a page of its own, from the match rather than the channel. */}
    {onMatches && <FilterChip active={false} label={tx('Matchs', 'Matches')} onPress={onMatches} />}
    {(compact ? QUICK_THEMES.slice(0, 3) : QUICK_THEMES).map((theme) => <FilterChip active={filters.theme === theme} key={theme} label={contentThemeLabel(theme, language)} onPress={() => onChange({ ...filters, theme: filters.theme === theme ? undefined : theme })} />)}
    {!compact && <FilterChip active={Boolean(filters.country)} label={tx('Pays', 'Countries')} onPress={onCountries} />}
    <FilterChip active={Boolean((compact && filters.country) || filters.network || filters.language || filters.quality || filters.category || filters.playlistId)} label={compact ? tx('Filtres', 'Filters') : tx('Plus de filtres', 'More filters')} onPress={compact ? onCountries : onMore} />
  </ScrollView>;
}

const clock = (value: string, language: string) => new Date(value).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });

/** A programme of tonight: its time first, then the title and the channel. */
export function ProgrammeCard({ station, slot, width, now, onPress, autoFocus }: { station: LiveStation; slot: GuideSlot; width: number; now: number; onPress: () => void; autoFocus?: boolean }) {
  const { language, tx } = useI18n();
  const [failed, setFailed] = useState(false);
  const onAir = Date.parse(slot.startsAt) <= now && Date.parse(slot.endsAt) > now;
  const minutes = Math.round((Date.parse(slot.endsAt) - Date.parse(slot.startsAt)) / 60_000);
  const logo = station.logoUrl && !failed ? station.logoUrl : null;
  return <FocusableCard accessibilityLabel={[clock(slot.startsAt, language), slot.title, station.name, onAir ? tx('en cours', 'on now') : null].filter(Boolean).join(', ')} accessibilityRole="button"
    autoFocus={autoFocus} focusKey={`programme:${station.id}:${slot.startsAt}`} onPress={onPress} style={[styles.programme, { width }]}>
    <View style={styles.programmeTop}>
      <Text style={styles.time}>{clock(slot.startsAt, language)}</Text>
      {onAir ? <Text style={styles.onAir}>{tx('En cours', 'On now')}</Text> : minutes > 0 ? <Text style={styles.meta}>{tx(`${minutes} min`, `${minutes} min`)}</Text> : null}
    </View>
    <Text numberOfLines={2} style={styles.programmeTitle}>{slot.title}</Text>
    <View style={styles.channel}>
      <View style={styles.logoBox}>{logo ? <Image accessible={false} contentFit="contain" onError={() => setFailed(true)} source={{ uri: logo }} style={styles.logo} /> : <Text style={styles.logoText}>{station.name.slice(0, 3).toUpperCase()}</Text>}</View>
      <Text numberOfLines={1} style={styles.meta}>{station.name}</Text>
    </View>
  </FocusableCard>;
}

const styles = StyleSheet.create({
  chipRow: { flexGrow: 0 },
  chips: { gap: spacing.sm, padding: 4 },
  programme: { backgroundColor: colors.surface, gap: spacing.sm, minHeight: 150, padding: spacing.md },
  programmeTop: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  time: { color: colors.accent, fontSize: textScale.sectionTitle, fontWeight: '700' },
  onAir: { color: colors.live, fontSize: textScale.meta, fontWeight: '700' },
  programmeTitle: { color: colors.text, fontSize: textScale.cardTitle, fontWeight: '600', minHeight: 40 },
  channel: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, marginTop: 'auto' },
  logoBox: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.sm, height: 28, justifyContent: 'center', width: 40 },
  logo: { height: 22, width: 34 },
  logoText: { color: colors.text, fontSize: textScale.badge, fontWeight: '700' },
  meta: { color: colors.textMuted, flexShrink: 1, fontSize: textScale.meta },
});
