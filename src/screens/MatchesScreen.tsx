import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, StyleSheet, View } from 'react-native';

import { FocusableCard } from '../components/FocusableCard';
import { matchVersionText } from '../components/MatchCard';
import { EmptyState } from '../components/NexusUI';
import { Text } from '../components/NexusText';
import { Screen } from '../components/Screen';
import { AppBar, LiveDot } from '../components/ui';
import { useViewingConnection } from '../hooks/useViewingConnection';
import { useI18n } from '../i18n';
import { LiveCatalogRepository, staleLiveCatalog } from '../repositories/LiveCatalogRepository';
import { guideBetween, type GuideSlot } from '../repositories/LiveProgrammeRepository';
import { airingLabel } from '../services/airingTime';
import { bestLiveVariant, type LiveStation } from '../services/liveCatalog';
import { watchMatch } from '../services/matchContext';
import { sportEventStationsInSlices, tonightMatches, type MatchVersion, type SportEventStation, type SportMatch } from '../services/sportEvents';
import { experience } from '../storage/experience';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';
import { useScreenSize } from '../theme/screen';
import { colors, radii, spacing, typography } from '../theme/tokens';

const textScale = Platform.isTV ? typography.tv : typography.mobile;
/** « Du jour »: on air now and in the next hours, up to the night. */
const MATCH_HOURS = 18;
/** Channels written on a match's line; the others behind « + N ». */
const SHOWN_VERSIONS = 3;
const eventsByCatalog = new WeakMap<readonly LiveStation[], SportEventStation[]>();

/**
 * « Matchs du jour »: every match on air and to come, whatever its country, each with the channels showing
 * it in every language (the viewer's first). A press plays the first; a channel's chip plays that one.
 */
export function MatchesScreen() {
  const { language, tx } = useI18n();
  const router = useRouter();
  const { gutter } = useScreenSize();
  const [choices] = useState(experience.get);
  const connection = useViewingConnection(choices.dataMode);
  const [matches, setMatches] = useState<SportMatch[] | null>(null);
  const [clock, setClock] = useState(Date.now);
  const [expanded, setExpanded] = useState<string | null>(null);
  const languages = useMemo(() => [...new Set([...choices.liveLanguages, language])], [choices.liveLanguages, language]);

  useFocusEffect(useCallback(() => {
    let active = true;
    const read = async () => {
      const catalog = staleLiveCatalog() ?? await new LiveCatalogRepository().load();
      const stations = catalog.stations;
      const now = Date.now();
      let events = eventsByCatalog.get(stations);
      if (!events) {
        const found = await sportEventStationsInSlices(stations, now, () => active);
        if (!found) return;
        eventsByCatalog.set(stations, found); events = found;
      }
      const sports = stations.filter((station) => station.theme === 'sports').slice(0, 160);
      const schedule: ReadonlyMap<string, GuideSlot[]> = await guideBetween(sports, new Date(now), new Date(now + MATCH_HOURS * 3_600_000), 160).catch(() => new Map());
      if (!active) return;
      setClock(now);
      setMatches(tonightMatches(events, sports, schedule, now, languages, 200, MATCH_HOURS));
    };
    void read().catch(() => { if (active) setMatches([]); });
    // Matches start and end: the list is read again every minute.
    const timer = setInterval(() => void read().catch(() => undefined), 60_000);
    return () => { active = false; clearInterval(timer); };
  }, [languages]));

  const play = (match: SportMatch, version: MatchVersion) => {
    watchMatch(match);
    const variant = bestLiveVariant(version.station, languages, connection.mode, liveCatalogPreferences.health());
    router.push({ pathname: '/player/[channelId]', params: { channelId: variant.id } });
  };
  const goBack = () => { if (router.canGoBack()) router.back(); else router.replace('/(tabs)'); };

  return <Screen>
    <AppBar onBack={goBack} title={tx('Matchs du jour', 'Today’s matches')} />
    {matches === null ? <View style={styles.loading}><ActivityIndicator color={colors.accent} /><Text style={styles.meta}>{tx('Recherche des matchs dans vos chaînes…', 'Looking for matches in your channels…')}</Text></View>
      : <FlatList contentContainerStyle={[styles.list, { paddingHorizontal: gutter }]} data={matches} keyExtractor={(item) => item.key}
        ListEmptyComponent={<EmptyState icon="football-outline" title={tx('Aucun match annoncé pour aujourd’hui', 'No match listed for today')} detail={tx('Les matchs viennent des chaînes événement de votre source et du guide des chaînes sport. Revenez plus tard : la liste se met à jour avec vos chaînes.', 'Matches come from your source’s event channels and the sports channels’ guide. Come back later: the list updates with your channels.')} />}
        renderItem={({ item, index }) => {
          const open = expanded === item.key;
          const shown = open ? item.versions : item.versions.slice(0, SHOWN_VERSIONS);
          const hidden = item.versions.length - shown.length;
          const when = item.live ? null : airingLabel(item.startsAt, item.endsAt, clock, language);
          return <View style={styles.match} testID={`match-${item.key}`}>
            <FocusableCard accessibilityLabel={[item.title, item.live ? tx('en direct', 'live') : when, item.detail, tx(`sur ${matchVersionText(item.versions[0]!)}`, `on ${matchVersionText(item.versions[0]!)}`)].filter(Boolean).join(', ')}
              accessibilityRole="button" autoFocus={index === 0} onPress={() => play(item, item.versions[0]!)} style={styles.head}>
              <View style={styles.when}>{item.live ? <LiveDot label={tx('Direct', 'Live')} /> : <Text style={styles.time}>{when}</Text>}</View>
              <View style={styles.copy}>
                <Text numberOfLines={2} style={styles.title}>{item.title}</Text>
                {item.detail && <Text numberOfLines={1} style={styles.meta}>{item.detail}</Text>}
              </View>
            </FocusableCard>
            <View style={styles.versions}>
              {shown.map((version) => <FocusableCard key={version.station.id} accessibilityLabel={tx(`Regarder sur ${matchVersionText(version)}`, `Watch on ${matchVersionText(version)}`)} accessibilityRole="button"
                onPress={() => play(item, version)} style={styles.version} testID={`match-version-${version.station.id}`}>
                <Text numberOfLines={1} style={styles.versionText}>{matchVersionText(version)}</Text>
              </FocusableCard>)}
              {hidden > 0 && <FocusableCard accessibilityLabel={tx(`${hidden} autres chaînes`, `${hidden} more channels`)} accessibilityRole="button" onPress={() => setExpanded(item.key)} style={styles.version}>
                <Text style={styles.versionText}>{`+ ${hidden}`}</Text>
              </FocusableCard>}
            </View>
          </View>;
        }} />}
  </Screen>;
}

const styles = StyleSheet.create({
  loading: { alignItems: 'center', flex: 1, gap: spacing.md, justifyContent: 'center' },
  list: { gap: spacing.md, paddingBottom: spacing.xl, paddingTop: spacing.sm },
  match: { backgroundColor: colors.surface, borderRadius: radii.md, gap: spacing.sm, padding: spacing.sm },
  head: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, padding: spacing.sm },
  when: { minWidth: Platform.isTV ? 120 : 76 },
  time: { color: colors.text, fontSize: textScale.label, fontWeight: '700' },
  copy: { flex: 1, gap: 2 },
  title: { color: colors.text, fontSize: textScale.cardTitle, fontWeight: '700' },
  meta: { color: colors.textMuted, fontSize: textScale.meta },
  versions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.xs },
  version: { backgroundColor: colors.surfaceRaised, borderRadius: radii.sm, justifyContent: 'center', minHeight: 44, paddingHorizontal: spacing.md },
  versionText: { color: colors.text, fontSize: textScale.meta, fontWeight: '600' },
});
