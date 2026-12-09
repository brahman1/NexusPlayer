import { Image } from 'expo-image';
import { screenSizeOf } from '../theme/screen';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, StyleSheet, View, type ViewToken } from 'react-native';

import { FocusableCard } from '../components/FocusableCard';
import { cellAt, cellMoment } from '../services/guideFocus';
import { LiveModeSwitch, LiveQuickFilters, type LiveMode } from '../components/LiveBrowse';
import { LiveFilterSheet, LiveModal, type LiveFacetSection } from '../components/LiveCatalogUI';
import { ActionButton, EmptyState } from '../components/NexusUI';
import { Text } from '../components/NexusText';
import { Screen } from '../components/Screen';
import { useViewingConnection } from '../hooks/useViewingConnection';
import { useI18n } from '../i18n';
import { LiveCatalogRepository, staleLiveCatalog, type LiveCatalog } from '../repositories/LiveCatalogRepository';
import { guideBetween, stationsWithGuide, type GuideSlot } from '../repositories/LiveProgrammeRepository';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
import { alignToEpgSlot, EPG_SLOT_MINUTES, shiftHours } from '../services/epgTimeline';
import { guideLoading, subscribeGuideUpdates } from '../services/guideUpdates';
import { bestLiveVariant, filterLiveCatalog, liveFacets, type LiveFilters, type LiveStation } from '../services/liveCatalog';
import { laneLayout } from '../services/liveSchedule';
import { perfMark } from '../services/perfMarkers';
import { canReplay } from '../services/catchup';
import { replayChannel } from '../repositories/replayRepository';
import { rankLiveStations } from '../services/personalization';
import { experience } from '../storage/experience';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';
import { preferences } from '../storage/preferences';
import { colors, radii, spacing, typography } from '../theme/tokens';
import Ionicons from '@expo/vector-icons/Ionicons';
import { AppBar, Segmented } from '../components/ui';

const repository = new LiveCatalogRepository();
const textScale = Platform.isTV ? typography.tv : typography.mobile;
const ROW_HEIGHT = Platform.isTV ? 72 : 64;
const VIEWABILITY = { itemVisiblePercentThreshold: 5, minimumViewTime: 120 };
type Selected = { station: LiveStation; slot: GuideSlot };

/**
 * The TV guide: one row per channel with a guide (favorites and the user's choices first), a few
 * hours at a time with a red line at the current time. A programme on air plays its channel; any
 * other opens its description. Rows read their programmes when they come into view.
 */
export function GuideScreen() {
  const { language, tx } = useI18n();
  const router = useRouter();
  const [width, setWidth] = useState(0);
  const [catalog, setCatalog] = useState<LiveCatalog | null>(staleLiveCatalog);
  const [generation, setGeneration] = useState(0);
  const [filters, setFilters] = useState<LiveFilters>({});
  const [filterSheet, setFilterSheet] = useState<LiveFacetSection | null>(null);
  const [windowStart, setWindowStart] = useState(() => alignToEpgSlot(new Date()));
  const [now, setNow] = useState(() => Date.now());
  const [guided, setGuided] = useState<{ key: string; stations: LiveStation[] } | null>(null);
  const [schedules, setSchedules] = useState<{ key: string; rows: ReadonlyMap<string, GuideSlot[]> }>({ key: '', rows: new Map() });
  const [selected, setSelected] = useState<Selected | null>(null);
  // The version of the selected channel that keeps a recording of past programmes, if any.
  const [replay, setReplay] = useState<{ station: string; channelId: string; days: number } | null>(null);
  useEffect(() => {
    if (!selected || Date.parse(selected.slot.endsAt) > Date.now()) return;
    let active = true;
    const station = selected.station.id;
    replayChannel(selected.station.variants.map((variant) => variant.id))
      .then((found) => { if (active) setReplay(found && { station, ...found }); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [selected]);
  const replayable = selected && replay?.station === selected.station.id && canReplay(selected.slot, replay.days) ? replay : null;
  // The guide still downloading: each batch it brings is read again, without emptying the screen.
  const [revision, setRevision] = useState(0);
  const [downloading, setDownloading] = useState(guideLoading);
  const choices = experience.get();
  const connection = useViewingConnection(choices.dataMode);
  const compact = width > 0 && screenSizeOf(width, 0).compact;
  const hours = compact ? 2 : 3;
  const windowEnd = useMemo(() => shiftHours(windowStart, hours), [windowStart, hours]);
  const padding = compact ? 12 : spacing.xl;
  const channelWidth = compact ? 112 : Platform.isTV ? 200 : 180;
  const laneWidth = Math.max(240, width - 2 * padding - channelWidth);
  const perMinute = laneWidth / (hours * 60);

  useEffect(() => subscribeCatalogInvalidation(() => setGeneration((value) => value + 1)), []);
  useEffect(() => subscribeGuideUpdates(() => { setRevision((value) => value + 1); setDownloading(guideLoading()); }), []);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer); }, []);
  useFocusEffect(useCallback(() => {
    let active = true;
    // After a synchronization the channels are read again: meanwhile, the last saved catalog.
    void repository.stale().then((value) => { if (active && value) setCatalog((current) => current ?? value); });
    void repository.load(generation).then((value) => repository.activity(value)).then((value) => { if (active) setCatalog(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [generation]));

  const ranked = useMemo(() => rankLiveStations(catalog?.stations ?? [], choices, experience.history(), experience.less()).map((item) => item.station),
    // The ranking follows the catalog; preferences are read again when it reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [catalog]);
  const facets = useMemo(() => liveFacets(catalog?.stations ?? []), [catalog]);
  const sourceNames = useMemo(() => new Map(catalog?.sources.map((source) => [source.id, source.name]) ?? []), [catalog]);
  const filtered = useMemo(() => filterLiveCatalog(ranked, filters), [ranked, filters]);
  const listKey = `${windowStart.getTime()}|${JSON.stringify(filters)}|${filtered.length}|${catalog ? 'ready' : 'none'}`;
  useEffect(() => {
    if (!catalog) return;
    let active = true;
    // A new guide batch keeps the rows shown until the list read again replaces them.
    void stationsWithGuide(filtered, windowStart, windowEnd).then((stations) => { if (active) setGuided({ key: listKey, stations }); })
      .catch(() => { if (active) setGuided((current) => current?.key === listKey ? current : { key: listKey, stations: [] }); });
    return () => { active = false; };
  }, [catalog, filtered, listKey, revision, windowEnd, windowStart]);

  // Programmes of the rows in view, read in small batches for the window on screen.
  const scheduleKey = `${windowStart.getTime()}`;
  const asked = useRef(new Set<string>());
  // Opening the guide to its first programmes, measured once.
  const [openedAt] = useState(() => Date.now());
  const measured = useRef(false);
  // Android TV moves the focus to a row below the screen without scrolling the list to it: the list
  // follows the focused row itself, a third of the way down, so the rows around it stay in sight.
  const list = useRef<FlatList<LiveStation>>(null);
  const focusedRow = useRef(-1);
  const revealRow = useCallback((index: number) => {
    if (!Platform.isTV || focusedRow.current === index) return;
    focusedRow.current = index;
    list.current?.scrollToIndex({ index, viewPosition: 0.3, animated: true });
  }, []);
  // Moving up or down keeps the time the viewer was at (set by moving sideways): the cell covering it is
  // focused, not the one Android finds nearest by its edges, later at every row.
  const focusMoment = useRef<{ row: string; moment: number } | null>(null);
  const [wanted, setWanted] = useState<{ row: string; startsAt: string; window: number } | null>(null);
  const wantedNow = useRef(wanted);
  useEffect(() => { wantedNow.current = wanted; }, [wanted]);
  // Another time slot shown: the time the viewer was at no longer holds.
  useEffect(() => { focusMoment.current = null; }, [windowStart]);
  const focusCell = useCallback((station: LiveStation, rowSlots: readonly GuideSlot[], slot: GuideSlot) => {
    const last = focusMoment.current;
    const asked = wantedNow.current;
    if (asked?.row === station.id && asked.startsAt === slot.startsAt) { setWanted(null); return; }
    if (!last || last.row === station.id) {
      focusMoment.current = { row: station.id, moment: cellMoment(slot, windowStart.getTime(), Date.now()) };
      return;
    }
    focusMoment.current = { row: station.id, moment: last.moment };
    const target = rowSlots[cellAt(rowSlots, last.moment, windowStart.getTime(), windowEnd.getTime())];
    if (target && target !== slot) setWanted({ row: station.id, startsAt: target.startsAt, window: windowStart.getTime() });
  }, [windowEnd, windowStart]);
  const listData = useMemo(() => ({ rows: schedules, wanted }), [schedules, wanted]);
  // The rows in view, read again when the guide brings more programmes.
  const inView = useRef<LiveStation[]>([]);
  const read = useCallback((stations: LiveStation[]) => {
    const key = `${windowStart.getTime()}`;
    const missing = stations.filter((station) => !asked.current.has(`${key}|${station.id}`));
    if (!missing.length) return;
    for (const station of missing) asked.current.add(`${key}|${station.id}`);
    void guideBetween(missing, windowStart, windowEnd, missing.length).then((found) => {
      if (!measured.current) { measured.current = true; perfMark('rows', openedAt, { stations: missing.length }, 'guide'); }
      setSchedules((previous) => {
        const rows = new Map(previous.key === key ? previous.rows : []);
        for (const [id, slots] of found) rows.set(id, slots);
        return { key, rows };
      });
    }).catch(() => undefined);
  }, [openedAt, windowEnd, windowStart]);
  const reader = useRef(read);
  useEffect(() => { reader.current = read; }, [read]);
  const [onViewable] = useState(() => ({ viewableItems }: { viewableItems: ViewToken<LiveStation>[] }) => {
    inView.current = viewableItems.flatMap((token) => token.item ? [token.item] : []);
    reader.current(inView.current);
  });
  useEffect(() => {
    if (!revision) return;
    asked.current.clear();
    reader.current(inView.current);
  }, [revision]);
  const stations = guided?.key === listKey ? guided.stations : null;
  // A new window: the rows already on screen read it at once.
  useEffect(() => { if (stations?.length) read(stations.slice(0, 12)); }, [read, stations]);

  const shift = (deltaHours: number) => setWindowStart((value) => shiftHours(value, deltaHours));
  const toNow = () => setWindowStart(alignToEpgSlot(new Date()));
  const play = (station: LiveStation) => router.push({ pathname: '/player/[channelId]', params: { channelId: bestLiveVariant(station, preferences.getPreferredLanguages(), connection.mode, liveCatalogPreferences.health()).id } });
  const changeMode = (mode: LiveMode) => { if (mode !== 'guide') router.navigate({ pathname: '/(tabs)/live', params: { mode } }); };
  const time = (value: number | string) => new Date(value).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
  const dayLabel = windowStart.toLocaleDateString(language, { weekday: 'long', day: 'numeric', month: 'long' });
  const day = dayLabel.charAt(0).toUpperCase() + dayLabel.slice(1);
  const slots = Array.from({ length: hours * 60 / EPG_SLOT_MINUTES }, (_, index) => windowStart.getTime() + index * EPG_SLOT_MINUTES * 60_000);
  const nowLeft = now >= windowStart.getTime() && now < windowEnd.getTime() ? (now - windowStart.getTime()) / 60_000 * perMinute : null;
  const rows = schedules.key === scheduleKey ? schedules.rows : null;
  // A phone: « Guide · Demain », Now and Filters in the bar, the three views, then the grid. Earlier and
  // later sit in the corner of the time ruler (a long press jumps a whole day).
  const daysAway = Math.round((new Date(windowStart).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  const shortDay = daysAway === 0 ? tx('Aujourd’hui', 'Today') : daysAway === 1 ? tx('Demain', 'Tomorrow') : daysAway === -1 ? tx('Hier', 'Yesterday') : windowStart.toLocaleDateString(language, { weekday: 'short', day: 'numeric' });
  const activeFilters = Object.values(filters).filter((value) => Array.isArray(value) ? value.length > 0 : Boolean(value)).length;
  const onNow = nowLeft !== null;

  return <Screen navigation><View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={[styles.root, { paddingHorizontal: padding }]}>
    {compact ? <View style={[styles.phoneTop, { marginHorizontal: -padding }]}>
      <AppBar actions={[
        { icon: 'locate-outline', label: tx('Revenir à maintenant', 'Back to now'), active: !onNow, onPress: toNow, testID: 'guide-now' },
        { icon: 'options-outline', label: tx('Filtres', 'Filters'), active: activeFilters > 0, badge: activeFilters || undefined, onPress: () => setFilterSheet('themes'), testID: 'guide-filters' },
      ]} title={`${tx('Guide', 'Guide')} · ${shortDay}`} />
      <View style={{ paddingHorizontal: padding }}><Segmented onChange={changeMode} options={[{ key: 'now', label: tx('Maintenant', 'Now') }, { key: 'tonight', label: tx('Ce soir', 'Tonight') }, { key: 'guide', label: tx('Guide', 'Guide') }]} testID="guide-mode" value={'guide' as LiveMode} /></View>
    </View> : <>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.title}>{tx('Guide TV', 'TV guide')}</Text>
        <LiveModeSwitch mode="guide" onChange={changeMode} />
        <View style={styles.spacer} />
        <Text style={styles.day}>{day}</Text>
      </View>
      <View style={styles.toolbar}>
        <LiveQuickFilters filters={filters} myCountries={choices.countries} onChange={setFilters} onCountries={() => setFilterSheet('countries')} onMore={() => setFilterSheet('networks')} />
        <View style={styles.navigation}>
          <ActionButton accessibilityLabel={tx('Jour précédent', 'Previous day')} icon="play-skip-back" label="" onPress={() => shift(-24)} variant="secondary" />
          <ActionButton accessibilityLabel={tx('Deux heures plus tôt', 'Two hours earlier')} icon="chevron-back" label="2 h" onPress={() => shift(-2)} variant="secondary" />
          <ActionButton icon="locate-outline" label={tx('Maintenant', 'Now')} onPress={toNow} variant="secondary" />
          <ActionButton accessibilityLabel={tx('Deux heures plus tard', 'Two hours later')} icon="chevron-forward" label="2 h" onPress={() => shift(2)} variant="secondary" />
          <ActionButton accessibilityLabel={tx('Jour suivant', 'Next day')} icon="play-skip-forward" label="" onPress={() => shift(24)} variant="secondary" />
        </View>
      </View>
    </>}
    {width > 0 && <View style={styles.timeline}>
      {compact ? <View style={[styles.pager, { width: channelWidth }]}>
        <FocusableCard accessibilityHint={tx('Appui long : jour précédent', 'Long press: previous day')} accessibilityLabel={tx('Plus tôt', 'Earlier')} accessibilityRole="button" onLongPress={() => shift(-24)} onPress={() => shift(-hours)} still style={styles.pagerButton} testID="guide-earlier"><Ionicons color={colors.text} name="chevron-back" size={20} /></FocusableCard>
        <FocusableCard accessibilityHint={tx('Appui long : jour suivant', 'Long press: next day')} accessibilityLabel={tx('Plus tard', 'Later')} accessibilityRole="button" onLongPress={() => shift(24)} onPress={() => shift(hours)} still style={styles.pagerButton} testID="guide-later"><Ionicons color={colors.text} name="chevron-forward" size={20} /></FocusableCard>
      </View> : <View style={{ width: channelWidth }} />}
      <View style={[styles.lane, { width: laneWidth }]}>
        {slots.map((slot) => <Text key={slot} style={[styles.slot, { left: (slot - windowStart.getTime()) / 60_000 * perMinute }]}>{time(slot)}</Text>)}
        {nowLeft !== null && <View style={[styles.nowMark, { left: nowLeft - 4 }]} />}
      </View>
    </View>}
    {downloading && stations !== null && stations.length > 0 && <Text style={styles.muted}>{tx('Guide en cours de chargement…', 'Guide loading…')}</Text>}
    {!catalog || !stations || (downloading && stations.length === 0) ? <View style={styles.loading}><ActivityIndicator color={colors.accent} />
      <Text style={styles.muted}>{downloading ? tx('Guide en cours de chargement…', 'Guide loading…') : tx('Lecture du guide…', 'Reading the guide…')}</Text></View>
      : stations.length === 0 ? <EmptyState icon="calendar-outline" title={tx('Aucun programme sur ce créneau', 'No programme in this time slot')} detail={tx('Le guide vient de vos sources. Essayez un autre créneau, un autre jour ou Toutes les chaînes.', 'The guide comes from your sources. Try another time, another day or All channels.')} action={<ActionButton label={tx('Revenir à maintenant', 'Back to now')} onPress={() => { toNow(); setFilters({}); }} />} />
        : width > 0 && <FlatList ref={list} removeClippedSubviews={!Platform.isTV} data={stations} extraData={listData} getItemLayout={(_, index) => ({ index, length: ROW_HEIGHT, offset: ROW_HEIGHT * index })}
          initialNumToRender={10} keyExtractor={(item) => item.id} maxToRenderPerBatch={8} onViewableItemsChanged={onViewable} viewabilityConfig={VIEWABILITY} windowSize={5}
          contentContainerStyle={styles.rows}
          renderItem={({ item, index }) => <GuideRow channelWidth={channelWidth} first={index === 0} laneWidth={laneWidth} onFocusCell={(rowSlots, slot) => { revealRow(index); focusCell(item, rowSlots, slot); }} wantedStart={wanted?.row === item.id && wanted.window === windowStart.getTime() ? wanted.startsAt : null} now={now} nowLeft={nowLeft} perMinute={perMinute}
            slots={rows?.get(item.id) ?? null} station={item} windowEnd={windowEnd.getTime()} windowStart={windowStart.getTime()}
            onSelect={(slot) => Date.parse(slot.startsAt) <= now && Date.parse(slot.endsAt) > now ? play(item) : setSelected({ station: item, slot })} />} />}
    {filterSheet && <LiveFilterSheet stations={catalog?.stations ?? []} facets={facets} filters={filters} initialSection={filterSheet} sourceNames={sourceNames} onChange={(value) => { const next = { ...value }; delete next.query; setFilters(next); }} onClose={() => setFilterSheet(null)} />}
    {selected && <LiveModal title={selected.slot.title} onClose={() => setSelected(null)}>
      <View style={styles.detail}>
        <Text style={styles.detailMeta}>{selected.station.name} · {new Date(selected.slot.startsAt).toLocaleDateString(language, { weekday: 'long', day: 'numeric', month: 'long' })} · {time(selected.slot.startsAt)} – {time(selected.slot.endsAt)}</Text>
        <Text style={styles.detailText}>{selected.slot.description?.trim() || tx('Aucune description fournie par le guide.', 'No description provided by the guide.')}</Text>
        {replayable && <ActionButton icon="play-back" label={tx('Revoir ce programme', 'Watch this programme')} testID="guide-replay"
          onPress={() => { setSelected(null); router.push({ pathname: '/watch/replay/[channelId]', params: { channelId: replayable.channelId, start: selected.slot.startsAt, end: selected.slot.endsAt, title: selected.slot.title } }); }} />}
        <ActionButton icon="play" label={tx('Regarder la chaîne', 'Watch the channel')} onPress={() => { setSelected(null); play(selected.station); }} variant={replayable ? 'secondary' : undefined} />
      </View>
    </LiveModal>}
  </View></Screen>;
}

function GuideRow({ station, slots, first, channelWidth, laneWidth, perMinute, windowStart, windowEnd, now, nowLeft, onSelect, onFocusCell, wantedStart }: {
  station: LiveStation; slots: GuideSlot[] | null; first: boolean; channelWidth: number; laneWidth: number; perMinute: number;
  windowStart: number; windowEnd: number; now: number; nowLeft: number | null; onSelect: (slot: GuideSlot) => void;
  onFocusCell: (slots: readonly GuideSlot[], slot: GuideSlot) => void; wantedStart: string | null;
}) {
  const { language, tx } = useI18n();
  const [failed, setFailed] = useState(false);
  const time = (value: string) => new Date(value).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
  const onAirIndex = slots?.findIndex((slot) => Date.parse(slot.startsAt) <= now && Date.parse(slot.endsAt) > now) ?? -1;
  return <View style={[styles.row, { height: ROW_HEIGHT }]}>
    <View style={[styles.channel, { width: channelWidth }]}>
      <View style={styles.logoBox}>{station.logoUrl && !failed ? <Image accessible={false} contentFit="contain" onError={() => setFailed(true)} source={{ uri: station.logoUrl }} style={styles.logo} /> : <Text style={styles.logoText}>{station.name.slice(0, 3).toUpperCase()}</Text>}</View>
      <Text numberOfLines={2} style={styles.channelName}>{station.name}</Text>
    </View>
    <View style={[styles.lane, { width: laneWidth }]}>
      {slots === null ? <View style={styles.placeholder} /> : slots.length === 0 ? <Text style={styles.empty}>{tx('Programme non communiqué', 'No programme information')}</Text>
        : slots.map((slot, index) => {
          const { left, width } = laneLayout(slot, windowStart, windowEnd, perMinute);
          if (width <= 0) return null;
          const live = index === onAirIndex;
          return <FocusableCard accessibilityLabel={`${station.name}, ${time(slot.startsAt)}, ${slot.title}${live ? `, ${tx('en cours', 'on now')}` : ''}`} accessibilityRole="button"
            autoFocus={first && (live || onAirIndex < 0 && index === 0)} focusedStyle={styles.cellFocused} key={`${slot.startsAt}:${index}`} onFocus={() => onFocusCell(slots, slot)} onPress={() => onSelect(slot)}
            preferred={wantedStart === slot.startsAt} still
            style={[styles.cell, live && styles.cellLive, { left, width: Math.max(4, width - 3) }]}>
            {width > 44 && <Text numberOfLines={1} style={[styles.cellTitle, live && styles.cellTitleLive]}>{slot.title}</Text>}
            {width > 90 && <Text numberOfLines={1} style={styles.cellTime}>{time(slot.startsAt)} – {time(slot.endsAt)}</Text>}
          </FocusableCard>;
        })}
      {nowLeft !== null && <View pointerEvents="none" style={[styles.nowLine, { left: nowLeft }]} />}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, gap: spacing.sm, paddingTop: Platform.isTV ? spacing.lg : spacing.xs },
  titleRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  title: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '700' },
  spacer: { flexGrow: 1 },
  day: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  toolbar: { gap: spacing.sm },
  navigation: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  timeline: { alignItems: 'center', flexDirection: 'row', minHeight: 28, marginTop: spacing.xs },
  phoneTop: { gap: spacing.xs },
  pager: { flexDirection: 'row', gap: spacing.xs },
  pagerButton: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.pill, height: 40, justifyContent: 'center', width: 48 },
  lane: { overflow: 'hidden', position: 'relative' },
  slot: { color: colors.textMuted, fontSize: textScale.meta, fontWeight: '600', paddingLeft: 6, position: 'absolute', top: 4 },
  nowMark: { backgroundColor: colors.live, borderRadius: radii.xs, bottom: 0, height: 8, position: 'absolute', width: 8 },
  rows: { paddingBottom: 96 },
  row: { borderBottomColor: colors.border, borderBottomWidth: 1, flexDirection: 'row' },
  channel: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, paddingRight: spacing.sm },
  logoBox: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.sm, height: 36, justifyContent: 'center', width: 52 },
  logo: { height: 28, width: 44 },
  logoText: { color: colors.text, fontSize: textScale.badge, fontWeight: '700' },
  channelName: { color: colors.text, flexShrink: 1, fontSize: textScale.label, fontWeight: '600' },
  placeholder: { backgroundColor: colors.surface, borderRadius: radii.sm, bottom: 8, left: 0, opacity: 0.6, position: 'absolute', right: 0, top: 8 },
  empty: { color: colors.textMuted, fontSize: textScale.meta, left: spacing.sm, position: 'absolute', top: ROW_HEIGHT / 2 - 9 },
  cell: { backgroundColor: colors.surface, borderRadius: radii.sm, borderWidth: 2, bottom: 5, justifyContent: 'center', minHeight: 0, paddingHorizontal: spacing.sm, paddingVertical: 0, position: 'absolute', top: 5 },
  cellLive: { backgroundColor: colors.accentSurface },
  cellFocused: { backgroundColor: colors.surfaceRaised, borderColor: colors.focus },
  cellTitle: { color: colors.text, fontSize: textScale.label, fontWeight: '600' },
  cellTitleLive: { color: colors.accentStrong },
  cellTime: { color: colors.textMuted, fontSize: textScale.meta - 1, marginTop: 2 },
  nowLine: { backgroundColor: colors.live, bottom: 0, position: 'absolute', top: 0, width: 2 },
  loading: { alignItems: 'center', flex: 1, gap: spacing.md, justifyContent: 'center' },
  muted: { color: colors.textMuted, fontSize: textScale.body },
  detail: { gap: spacing.md },
  detailMeta: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  detailText: { color: colors.text, fontSize: textScale.body, lineHeight: 24 },
});
