import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { MediaChoiceOptions } from './MediaChoice';
import { Text } from './NexusText';
import { ActionButton, EmptyState, Panel } from './NexusUI';
import { RoundButton } from './ui';
import { localeOf, useI18n } from '../i18n';
import { useImportActivity } from '../services/importActivity';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { SQLitePlaylistRepository } from '../repositories/SQLitePlaylistRepository';
import { chooseXtreamMedia, isMediaReminderDue } from '../services/xtreamMedia';
import { mediaPlan, useMediaPlans, type MediaChoice } from '../storage/mediaPlan';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';

export type PendingMedia = { playlistId: string; name: string; choice: MediaChoice };

/** The Xtream sources whose films and series are not loaded: not chosen, chosen for tonight, or declined. */
export async function pendingMediaSources(): Promise<PendingMedia[]> {
  const sources = await new SQLitePlaylistRepository().list();
  return sources.filter((source) => source.sourceKind === 'xtream')
    .map((source) => ({ playlistId: source.id, name: source.name, choice: mediaPlan.choice(source.id) }))
    .filter((source) => source.choice === 'ask' || source.choice === 'tonight' || source.choice === 'off');
}

/** Read again when a choice changes or a source comes or goes. */
export function usePendingMedia() {
  const plans = useMediaPlans();
  const [sources, setSources] = useState<PendingMedia[]>([]);
  const [catalog, setCatalog] = useState(0);
  useEffect(() => subscribeCatalogInvalidation(() => setCatalog((value) => value + 1)), []);
  useEffect(() => {
    let active = true;
    void pendingMediaSources().then((found) => { if (active) setSources(found); }).catch(() => undefined);
    return () => { active = false; };
  }, [plans, catalog]);
  return sources;
}

/**
 * Films & Séries with nothing in it because the viewer has not loaded them: says so, and loads them on one
 * press. It is the empty screen itself, not a prompt over content, so it never insists.
 */
export function MediaNotLoaded({ source }: { source: PendingMedia }) {
  const { tx } = useI18n();
  const detail = source.choice === 'tonight'
    ? tx('Ils sont prévus cette nuit, à partir de 3 h. Vous pouvez aussi les charger maintenant : quelques minutes, le direct reste disponible.', 'They are planned for tonight, from 3 a.m. You can also load them now: a few minutes, live TV stays available.')
    : tx('Leur chargement prend quelques minutes. Le direct reste disponible pendant ce temps.', 'Loading them takes a few minutes. Live TV stays available meanwhile.');
  return <EmptyState icon="film-outline" title={tx('Les films et séries ne sont pas encore chargés', 'Movies and series are not loaded yet')} detail={detail}
    action={<ActionButton autoFocus icon="download-outline" label={tx('Charger maintenant', 'Load now')} onPress={() => chooseXtreamMedia(source.playlistId, 'now')} />} />;
}

/** Under a search that found no film or series while they are not loaded: why, and the way to load them. */
export function MediaSearchHint({ source }: { source: PendingMedia }) {
  const { tx } = useI18n();
  return <View style={[styles.row, styles.hint]}>
    <Text style={[styles.detail, styles.copy]}>{tx('Les films et séries ne sont pas encore chargés : ils n’apparaissent pas dans la recherche.', 'Movies and series are not loaded yet: they do not show in search.')}</Text>
    <ActionButton icon="download-outline" label={tx('Les charger', 'Load them')} variant="secondary" onPress={() => chooseXtreamMedia(source.playlistId, 'now')} />
  </View>;
}

const textScale = Platform.isTV ? typography.tv : typography.mobile;

/**
 * Home's card on films and series, one at a time:
 * - while they load: channels ✓ · films n · series n, with a bar;
 * - a source never answered for: the three choices;
 * - « only live TV » chosen a week ago: the offer, once (closing it is the answer).
 */
export function HomeMediaCard() {
  const { language, tx } = useI18n();
  const activity = useImportActivity();
  const pending = usePendingMedia();
  const count = (value: number) => value.toLocaleString(localeOf(language));
  if (activity && (activity.stage === 'movies' || activity.stage === 'series')) {
    const done = activity.stage === 'movies' ? 0.25 : 0.75;
    const movies = activity.stage === 'movies' ? tx('films en cours', 'movies loading') : tx(`${count(activity.movies)} films`, `${count(activity.movies)} movies`);
    const series = activity.stage === 'series' ? tx('séries en cours', 'series loading') : tx('séries ensuite', 'series next');
    return <Panel style={styles.card}>
      <View style={styles.copy}>
        <Text style={styles.title}>{tx('Films et séries en cours de chargement', 'Movies and series loading')}</Text>
        <Text style={styles.detail}>{tx(`Chaînes ✓ · ${movies} · ${series}`, `Channels ✓ · ${movies} · ${series}`)}</Text>
        <View accessible accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: done * 100 }} style={styles.track}><View style={[styles.bar, { width: `${done * 100}%` }]} /></View>
      </View>
    </Panel>;
  }
  const unanswered = pending.find((source) => source.choice === 'ask');
  if (unanswered) return <Panel style={styles.card}>
    <View style={styles.copy}>
      <Text style={styles.title}>{tx('Et les films et séries ?', 'And movies and series?')}</Text>
      <Text style={styles.detail}>{tx(`« ${unanswered.name} » : leur chargement prend quelques minutes.`, `"${unanswered.name}": loading them takes a few minutes.`)}</Text>
      <MediaChoiceOptions onChoose={(choice) => chooseXtreamMedia(unanswered.playlistId, choice)} />
    </View>
  </Panel>;
  const declined = pending.find((source) => isMediaReminderDue(mediaPlan.get(source.playlistId)));
  if (declined) return <Panel style={[styles.card, styles.row]}>
    <View style={styles.copy}>
      <Text style={styles.title}>{tx('Envie de films et séries ?', 'Fancy movies and series?')}</Text>
      <Text style={styles.detail}>{tx(`Vous regardez « ${declined.name} » en direct seulement. Ses films et séries se chargent en quelques minutes.`, `You watch "${declined.name}" as live TV only. Its movies and series load in a few minutes.`)}</Text>
    </View>
    <ActionButton icon="download-outline" label={tx('Charger', 'Load')} onPress={() => { mediaPlan.reminded(declined.playlistId); chooseXtreamMedia(declined.playlistId, 'now'); }} />
    <RoundButton icon="close" label={tx('Masquer cette carte', 'Hide this card')} onPress={() => mediaPlan.reminded(declined.playlistId)} testID="home-media-reminder-close" />
  </Panel>;
  return null;
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, gap: spacing.md },
  hint: { marginTop: spacing.lg },
  row: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg },
  copy: { flex: 1, gap: spacing.sm, minWidth: 220 },
  title: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  detail: { color: colors.textMuted, fontSize: textScale.body, lineHeight: 22 },
  track: { backgroundColor: colors.surfaceHigh, borderRadius: radii.pill, height: 6, overflow: 'hidden' },
  bar: { backgroundColor: colors.accent, borderRadius: radii.pill, height: 6 },
});
