import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useState, type PropsWithChildren, type ReactNode } from 'react';
import { FlatList, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, TextInput, View, type FlatListProps } from 'react-native';
import { Image } from 'expo-image';
import { Text } from './NexusText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../i18n';
import { EpgRepository } from '../repositories/EpgRepository';
import { localizedCountryName, localizedLanguageName, localizePresentationName } from '../services/channelPresentation';
import { contentThemeLabel, type ContentQuality, type ContentThemeId } from '../services/contentTaxonomy';
import { bestLiveVariant, contextualLiveFacets, filterLiveCatalog, liveSearchKey, type LiveFacet, type LiveFacets, type LiveFilters, type LiveStation, type LiveVariant } from '../services/liveCatalog';
import { colors, overlays, radii, spacing, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import { ActionButton, FilterChip } from './NexusUI';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';
import { ToastHost } from './Toast';
import type { LiveFamily } from '../services/liveFamilies';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

export function LiveLogo({ name, uri, compact = false }: { name: string; uri: string | null; compact?: boolean }) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  return <View accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.logo, compact && { width: 44, height: 44 }]}>{uri && uri !== failedUri
    ? <Image accessibilityIgnoresInvertColors onError={() => setFailedUri(uri)} contentFit="contain" source={{ uri }} style={[styles.logoImage, compact && { width: 36, height: 36 }]} />
    : <Text style={[styles.logoText, compact && { fontSize: textScale.label }]}>{name.slice(0, 3).toUpperCase()}</Text>}</View>;
}

export function LiveModal({ title, onClose, children }: PropsWithChildren<{ title: string; onClose: () => void }>) {
  const { tx } = useI18n();
  return <Modal animationType="fade" onRequestClose={onClose} transparent supportedOrientations={['portrait', 'landscape-left', 'landscape-right']} visible>
    <SafeAreaView style={styles.modalSafe}><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.backdrop}><View accessibilityViewIsModal style={styles.sheet}>
      <View style={styles.sheetHeader}><Text style={styles.sheetTitle}>{title}</Text><ActionButton autoFocus icon="close" label={tx('Fermer', 'Close')} onPress={onClose} variant="secondary" /></View>
      {children}
    </View></KeyboardAvoidingView></SafeAreaView>
    <ToastHost />
  </Modal>;
}

export type LiveFacetSection = 'themes' | 'networks' | 'countries' | 'languages' | 'qualities' | 'sources' | 'categories';
const FILTER_KEYS = { themes: 'theme', networks: 'network', countries: 'country', languages: 'language', qualities: 'quality', sources: 'playlistId', categories: 'category' } as const;

// TV FlatList adds a focus-guide wrapper. Give the scroll viewport its measured
// height rather than relying on flex propagation through that native wrapper.
function SheetList<T>({ style, ...props }: FlatListProps<T>) {
  const [height, setHeight] = useState(240);
  return <View style={styles.listViewport} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}><FlatList removeClippedSubviews={!Platform.isTV} {...props} style={[style, { height }]} /></View>;
}

export function LiveFilterSheet({ facets, filters, initialSection, sourceNames, onChange, onClose, stations }: {
  facets: LiveFacets; filters: LiveFilters; initialSection: LiveFacetSection; sourceNames: Map<string, string>;
  onChange: (filters: LiveFilters) => void; onClose: () => void;
  stations?: LiveStation[];
}) {
  const { language, tx } = useI18n();
  const [section, setSection] = useState(initialSection);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState(filters);
  const labels = { themes: tx('Thèmes', 'Interests'), networks: tx('Groupes de chaînes', 'Channel networks'), countries: tx('Pays', 'Countries'), languages: tx('Langues', 'Languages'), qualities: tx('Qualités', 'Qualities'), sources: tx('Sources', 'Sources'), categories: tx('Dossiers fournisseur', 'Provider folders') };
  const label = (facet: LiveFacet) => section === 'themes' ? contentThemeLabel(facet.value as ContentThemeId, language)
    : section === 'countries' ? localizedCountryName(facet.value, language)
      : section === 'languages' ? localizedLanguageName(facet.value, language)
        : section === 'sources' ? sourceNames.get(facet.value) ?? facet.value
          : section === 'qualities' ? facet.value.toUpperCase() : facet.value;
  const contextual = useMemo(() => stations ? contextualLiveFacets(stations, draft) : facets, [stations, draft, facets]);
  const items = contextual[section].filter((facet) => liveSearchKey(label(facet)).includes(liveSearchKey(query)));
  const selected = draft[FILTER_KEYS[section]];
  return <LiveModal title={tx('Trouvez votre chaîne', 'Find your channel')} onClose={onClose}>
    <SheetList data={[{ value: '', count: 0 }, ...items]} keyExtractor={(item) => item.value} keyboardShouldPersistTaps="handled" ListHeaderComponent={<View style={styles.stationHeader}>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.sectionTabs} contentContainerStyle={styles.chips}>
      {(Object.keys(labels) as LiveFacetSection[]).map((key) => <FilterChip active={section === key} key={key} label={labels[key]} onPress={() => { setSection(key); setQuery(''); }} />)}
    </ScrollView>
    <TextInput accessibilityLabel={tx('Rechercher dans les filtres', 'Search filters')} autoCorrect={false} placeholder={tx('Rechercher un groupe, un pays…', 'Search for a network, country…')} placeholderTextColor={colors.textMuted} style={styles.search} value={query} onChangeText={setQuery} />
    <Text accessibilityLiveRegion="polite" style={styles.caption}>{stations ? tx(`${filterLiveCatalog(stations, draft).length} chaînes pour votre sélection. Les choix s’adaptent aux autres filtres.`, `${filterLiveCatalog(stations, draft).length} channels match your selection. Choices adapt to the other filters.`) : tx('Les filtres se combinent. Les nombres indiquent les chaînes du catalogue, pas le nombre de variantes.', 'Filters combine. Counts show catalog channels, not stream variants.')}</Text>
    </View>} renderItem={({ item }) => <FocusableCard accessibilityRole="radio" accessibilityState={{ checked: (selected ?? '') === item.value }} onPress={() => setDraft((value) => ({ ...value, [FILTER_KEYS[section]]: item.value || undefined }))} style={styles.option}>
      <Ionicons color={(selected ?? '') === item.value ? colors.accent : colors.textMuted} name={(selected ?? '') === item.value ? 'radio-button-on' : 'radio-button-off'} size={22} />
      <Text style={styles.optionText}>{item.value ? label(item) : tx('Tout afficher', 'Show all')}</Text>{item.value !== '' && <Text style={styles.caption}>{item.count}</Text>}
    </FocusableCard>} />
    <View style={styles.actions}><ActionButton label={tx('Réinitialiser', 'Reset')} variant="secondary" onPress={() => setDraft({})} /><ActionButton icon="checkmark" label={tx('Afficher les chaînes', 'Show channels')} onPress={() => { onChange(draft); onClose(); }} /></View>
  </LiveModal>;
}

export function LiveStationSheet({ station, preferredLanguages, onPlay, onFavorite, onClose, trackOptions, qualityMode = 'auto', onCustomize }: {
  station: LiveStation; preferredLanguages: string[]; onPlay: (variant: LiveVariant) => void;
  onFavorite: () => Promise<void>; onClose: () => void; trackOptions?: ReactNode; qualityMode?: 'auto' | 'saver' | 'best';
  onCustomize?: () => void;
}) {
  const { language, tx } = useI18n();
  const [selectedLanguage, setSelectedLanguage] = useState<string | null>(null);
  const [selectedQuality, setSelectedQuality] = useState<ContentQuality | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [epg, setEpg] = useState<{ id: string; programmes: Awaited<ReturnType<EpgRepository['nowNext']>> }>({ id: '', programmes: [] });
  const matching = useMemo(() => station.variants.filter((v) => (!selectedLanguage || v.language === selectedLanguage) && (!selectedQuality || v.quality === selectedQuality)), [station, selectedLanguage, selectedQuality]);
  const recommended = useMemo(() => matching.length ? bestLiveVariant({ ...station, variants: matching }, preferredLanguages, qualityMode, liveCatalogPreferences.health()) : null, [matching, preferredLanguages, station, qualityMode]);
  const programmes = epg.id === recommended?.id ? epg.programmes : [];
  useEffect(() => {
    let active = true;
    if (recommended) void new EpgRepository().nowNext(recommended.playlistId, recommended.tvgId, recommended.tvgName, recommended.name)
      .then((value) => { if (active) setEpg({ id: recommended.id, programmes: value }); }).catch(() => { if (active) setEpg({ id: recommended.id, programmes: [] }); });
    return () => { active = false; };
  }, [recommended]);
  const languages = [...new Set(station.variants.map((v) => v.language).filter((value): value is string => Boolean(value)))];
  const qualities = [...new Set(station.variants.map((v) => v.quality).filter((value): value is ContentQuality => Boolean(value)))];
  const current = programmes.find((programme) => programme.startsAt <= new Date().toISOString());
  const next = programmes.find((programme) => programme.startsAt > new Date().toISOString());
  return <LiveModal title={localizePresentationName(station.name, language)} onClose={onClose}>
    <SheetList data={matching} keyExtractor={(item) => item.id} ListHeaderComponent={<View style={styles.stationHeader}>
    {trackOptions}
    {onCustomize && <ActionButton variant="secondary" icon="create-outline" label={tx('Personnaliser cette chaîne', 'Customize this channel')} onPress={onCustomize} />}
    <View style={styles.stationHeading}><LiveLogo name={station.name} uri={station.logoUrl} /><View style={styles.stationCopy}><Text style={styles.live}>{tx('● Direct', '● Live')}</Text><Text style={styles.optionText}>{station.network ?? contentThemeLabel(station.theme, language)}</Text><Text style={styles.caption}>{station.country ? localizedCountryName(station.country, language) : tx('Pays non précisé', 'Country unspecified')}</Text></View></View>
    {current && <Text numberOfLines={2} style={styles.programme}>{tx('Maintenant : ', 'Now: ')}{current.title}</Text>}
    {next && <Text numberOfLines={2} style={styles.caption}>{tx('Ensuite : ', 'Next: ')}{next.title}</Text>}
    <View style={styles.actions}>{recommended && <ActionButton icon="play" label={tx('Regarder', 'Watch')} onPress={() => onPlay(recommended)} />}<ActionButton disabled={saving} icon={station.isFavorite ? 'heart' : 'heart-outline'} label={station.isFavorite ? tx('Retirer des favoris', 'Remove favorite') : tx('Ajouter aux favoris', 'Add favorite')} variant="secondary" onPress={() => { setSaving(true); setError(false); void onFavorite().catch(() => setError(true)).finally(() => setSaving(false)); }} /></View>
    {error && <Text accessibilityRole="alert" style={styles.error}>{tx('Modification impossible. Réessayez.', 'Unable to save. Try again.')}</Text>}
    <Text style={styles.caption}>{tx('Qualités annoncées par la source. Le choix suggéré tient aussi compte des lectures récentes sur cet appareil ; la langue de l’édition ne change pas automatiquement.', 'Qualities are source-declared. The suggested choice also considers recent playback on this device; the edition language never changes automatically.')}</Text>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.sectionTabs}><FilterChip active={!selectedLanguage} label={tx('Toutes les langues', 'All languages')} onPress={() => setSelectedLanguage(null)} />{languages.map((value) => <FilterChip key={value} active={selectedLanguage === value} label={localizedLanguageName(value, language)} onPress={() => setSelectedLanguage(value)} />)}</ScrollView>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.sectionTabs}><FilterChip active={!selectedQuality} label={tx('Toutes les qualités', 'All qualities')} onPress={() => setSelectedQuality(null)} />{qualities.map((value) => <FilterChip key={value} active={selectedQuality === value} label={value.toUpperCase()} onPress={() => setSelectedQuality(value)} />)}</ScrollView>
    </View>} ListEmptyComponent={<Text style={styles.caption}>{tx('Aucune version pour cette combinaison. Choisissez une autre langue ou qualité.', 'No version matches this combination. Choose another language or quality.')}</Text>} renderItem={({ item, index }) => <FocusableCard accessibilityRole="button" accessibilityLabel={`${tx('Lire', 'Play')} ${station.name}, ${item.language ? localizedLanguageName(item.language, language) : tx('langue non précisée', 'language unspecified')}, ${item.quality?.toUpperCase() ?? tx('qualité non précisée', 'quality unspecified')}, ${item.sourceName}`} onPress={() => onPlay(item)} style={styles.option}>
      <Ionicons name="play-circle-outline" size={28} color={colors.accent} /><View style={styles.stationCopy}><Text style={styles.optionText}>{[item.language ? localizedLanguageName(item.language, language) : tx('Langue non précisée', 'Language unspecified'), item.quality?.toUpperCase()].filter(Boolean).join(' · ')}</Text><Text numberOfLines={2} style={styles.caption}>{item.sourceName} · {tx(`Flux ${index + 1}`, `Stream ${index + 1}`)}</Text></View>{item.id === recommended?.id && <Text style={styles.recommended}>{tx('Suggéré', 'Suggested')}</Text>}
    </FocusableCard>} />
  </LiveModal>;
}

/**
 * The versions of a channel (a long press on its row, the language button of the player): one line each,
 * its language first. A press plays that version; « ⋯ » opens its own sheet (qualities, favorite, customize).
 * `others`: the other channels showing the match watched, after the versions.
 */
export function LiveFamilySheet({ family, chosen, onPlay, onDetails, onClose, others = [] }: {
  family: LiveFamily; chosen: LiveStation; onPlay: (station: LiveStation) => void; onDetails?: (station: LiveStation) => void; onClose: () => void;
  others?: { station: LiveStation; label: string }[];
}) {
  const { language, tx } = useI18n();
  const describe = (station: LiveStation) => {
    const variant = station.variants[0];
    const tongue = variant?.language ? localizedLanguageName(variant.language, language) : station.country ? localizedCountryName(station.country, language) : tx('Langue non précisée', 'Language unspecified');
    const qualities = [...new Set(station.variants.map((item) => item.quality?.toUpperCase()).filter(Boolean))].join(' · ');
    return { tongue, detail: [station.country && variant?.language ? localizedCountryName(station.country, language) : null, qualities || null].filter(Boolean).join(' · ') };
  };
  return <LiveModal title={localizePresentationName(chosen.name, language)} onClose={onClose}>
    <Text style={styles.caption}>{tx('Chaque version est une chaîne à part, avec son propre commentaire : choisissez celle à regarder.', 'Each version is a channel of its own, with its own commentary: choose the one to watch.')}</Text>
    <SheetList data={[...family.members.map((station) => ({ station, label: null as string | null })), ...others]} keyExtractor={(item) => item.station.id} renderItem={({ item: entry, index }) => {
      const item = entry.station;
      if (entry.label !== null) return <View>
        {index === family.members.length && <Text style={[styles.optionText, styles.othersTitle]}>{tx('Autres chaînes du match', 'Other channels showing the match')}</Text>}
        <FocusableCard accessibilityLabel={tx(`Regarder sur ${entry.label}`, `Watch on ${entry.label}`)} accessibilityRole="button" onPress={() => onPlay(item)} style={styles.option} testID={`live-version-${item.id}`}>
          <Ionicons name="play-circle-outline" size={28} color={colors.text} />
          <View style={styles.stationCopy}><Text style={styles.optionText}>{entry.label}</Text></View>
        </FocusableCard>
      </View>;
      const { tongue, detail } = describe(item);
      return <View style={styles.versionRow}>
        <FocusableCard accessibilityLabel={tx(`Regarder en ${tongue}`, `Watch in ${tongue}`)} accessibilityRole="button" autoFocus={index === 0} onPress={() => onPlay(item)} style={[styles.option, styles.versionPlay]} testID={`live-version-${item.id}`}>
          <Ionicons name="play-circle-outline" size={28} color={item.id === chosen.id ? colors.accent : colors.text} />
          <View style={styles.stationCopy}><Text style={styles.optionText}>{tongue}</Text>{detail ? <Text style={styles.caption}>{detail}</Text> : null}</View>
        </FocusableCard>
        {onDetails && <FocusableCard accessibilityLabel={tx(`Plus d’options : ${tongue}`, `More options: ${tongue}`)} accessibilityRole="button" onPress={() => onDetails(item)} style={[styles.option, styles.versionMore]}>
          <Ionicons name="ellipsis-horizontal" size={22} color={colors.text} />
        </FocusableCard>}
      </View>;
    }} />
  </LiveModal>;
}

const styles = StyleSheet.create({
  versionRow: { flexDirection: 'row', gap: 8 },
  versionPlay: { flex: 1 },
  versionMore: { justifyContent: 'center', minWidth: 58 },
  othersTitle: { marginBottom: 8, marginTop: 8 },
  live: { color: colors.live, fontWeight: '700', fontSize: textScale.meta },
  caption: { color: colors.textMuted, fontSize: textScale.meta, lineHeight: 19 },
  logo: { backgroundColor: overlays.glassFaint, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center', width: 86, height: 60, overflow: 'hidden' },
  logoImage: { height: 48, width: 72 }, logoText: { color: colors.text, fontWeight: '900', fontSize: textScale.pageTitle },
  backdrop: { flex: 1, backgroundColor: overlays.video, alignItems: 'center', justifyContent: 'center', padding: 12 },
  modalSafe: { flex: 1 },
  sheet: { backgroundColor: colors.background, borderColor: colors.border, borderWidth: 1, borderRadius: radii.lg, width: '100%', maxWidth: 820, maxHeight: '96%', flex: 1, padding: 18, gap: 12 },
  sheetHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, justifyContent: 'space-between' },
  sheetTitle: { color: colors.text, fontWeight: '900', fontSize: textScale.pageTitle, flex: 1, minWidth: 150 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  sectionTabs: { flexGrow: 0, minHeight: 48, maxHeight: 70 }, chips: { gap: 8, alignItems: 'center', paddingVertical: 3, paddingHorizontal: 3 },
  search: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderWidth: 1, borderRadius: radii.md, padding: 14, minHeight: 48, color: colors.text, fontSize: textScale.body },
  listViewport: { flex: 1, minHeight: 60 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 13, marginBottom: 8, minHeight: 58 },
  optionText: { color: colors.text, fontWeight: '800', fontSize: textScale.body, flexShrink: 1 },
  stationHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.md }, stationCopy: { flex: 1, minWidth: 0, gap: 4 },
  stationHeader: { gap: 12, marginBottom: 12 },
  programme: { color: colors.text, fontSize: textScale.body, fontWeight: '700' }, recommended: { color: colors.accent, fontSize: textScale.badge, fontWeight: '900', flexShrink: 1 },
  error: { color: colors.danger, fontSize: textScale.label },
});
