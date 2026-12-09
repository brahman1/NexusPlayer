import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet } from 'react-native';
import { MediaChoiceOptions } from '../components/MediaChoice';
import { Text } from '../components/NexusText';
import { Screen } from '../components/Screen';
import { useI18n, localeOf } from '../i18n';
import { SQLitePlaylistRepository } from '../repositories/SQLitePlaylistRepository';
import { chooseXtreamMedia } from '../services/xtreamMedia';
import { mediaPlan } from '../storage/mediaPlan';
import type { Playlist } from '../types/domain';
import { colors, spacing, typography } from '../theme/tokens';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

/** The source the question is about: the one named, else the latest Xtream source still waiting for an answer. */
export async function sourceAwaitingMedia(playlistId?: string): Promise<Playlist | null> {
  const sources = (await new SQLitePlaylistRepository().list()).filter((source) => source.sourceKind === 'xtream');
  return sources.find((source) => source.id === playlistId) ?? sources.find((source) => mediaPlan.choice(source.id) === 'ask') ?? null;
}

/**
 * « C'est prêt »: the channels are classified and searchable, the guide comes in the background. One question
 * left, films and series now, tonight or never, then live TV.
 */
export function ReadyScreen() {
  const { language, tx } = useI18n();
  const router = useRouter();
  const { playlist } = useLocalSearchParams<{ playlist?: string }>();
  const [source, setSource] = useState<Playlist | null>(null);
  useEffect(() => {
    let active = true;
    void sourceAwaitingMedia(playlist).then((found) => {
      if (!active) return;
      // Nothing to ask (already answered): straight to live TV.
      if (!found) router.replace('/(tabs)/live');
      else setSource(found);
    }).catch(() => router.replace('/(tabs)/live'));
    return () => { active = false; };
  }, [playlist, router]);
  const channels = (source?.channelCount ?? 0).toLocaleString(localeOf(language));
  return <Screen>
    <ScrollView contentContainerStyle={styles.container}>
      <Text accessibilityRole="header" style={styles.title}>{tx('C’est prêt', 'You’re all set')}</Text>
      {source && <Text style={styles.subtitle}>{tx(`${channels} chaînes classées et cherchables. Le guide TV arrive en arrière-plan.`, `${channels} channels sorted and searchable. The TV guide is coming in the background.`)}</Text>}
      <Text style={styles.section}>{tx('Et les films et séries ?', 'And movies and series?')}</Text>
      <Text style={styles.subtitle}>{tx('Leur chargement prend plusieurs minutes. Le direct reste disponible pendant ce temps.', 'Loading them takes a few minutes. Live TV stays available meanwhile.')}</Text>
      {source && <MediaChoiceOptions onChoose={(choice) => { chooseXtreamMedia(source.id, choice); router.replace('/(tabs)/live'); }} />}
    </ScrollView>
  </Screen>;
}

const styles = StyleSheet.create({
  container: { alignSelf: 'center', gap: spacing.md, maxWidth: 1100, padding: spacing.xl, width: '100%' },
  title: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '700', letterSpacing: -0.5 },
  subtitle: { color: colors.textMuted, fontSize: textScale.body, lineHeight: 24, maxWidth: 820 },
  section: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700', marginTop: spacing.lg },
});
