import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import { Text } from '../components/NexusText';
import { ActionButton } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { castHeaderRight } from '../components/CastHeaderButton';
import { AdaptiveVideoPlayer } from '../components/AdaptiveVideoPlayer';
import { SQLiteChannelRepository } from '../repositories/SQLiteChannelRepository';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { resolveXtreamReplay } from '../services/xtreamImportService';
import { replayMarker } from '../services/catchup';
import { colors, spacing, typography } from '../theme/tokens';
import { useI18n } from '../i18n';
import { safeErrorMessage } from '../services/safeError';
import { useCatalogPlaybackAccess } from '../hooks/useCatalogPlaybackAccess';
import { playbackPresence } from '../services/playbackPresence';

const textScale = Platform.isTV ? typography.tv : typography.mobile;
const channels = new SQLiteChannelRepository();

/** A programme already aired, read from the provider's recording of the channel: played like a film, from its start. */
export function ReplayPlayerScreen() {
  const { tx } = useI18n();
  useEffect(() => playbackPresence.begin(), []);
  const { channelId, start, end, title } = useLocalSearchParams<{ channelId: string; start: string; end: string; title?: string }>();
  const parentalBlocked = useCatalogPlaybackAccess('channel', channelId);
  const [uri, setUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    let active = true;
    (async () => {
      if (!await aggregationRepository.canPlay('channel', channelId)) throw new Error(tx('Contenu protégé. Déverrouillez le contrôle parental dans les réglages.', 'Protected content. Unlock parental controls in Settings.'));
      const channel = await channels.findById(channelId);
      const marker = channel && replayMarker(channel.streamUrl, start, end);
      if (!channel || !marker) throw new Error(tx('Le replay n’est pas disponible pour cette chaîne.', 'Replay is not available for this channel.'));
      const address = await resolveXtreamReplay(channel.playlistId, marker);
      if (active) { setError(null); setUri(address); }
    })().catch((caught) => { if (active) setError(safeErrorMessage(caught)); });
    return () => { active = false; };
  }, [attempt, channelId, end, start, tx]);
  const name = title || tx('Replay', 'Replay');
  if (parentalBlocked) return <Screen><Text style={styles.error}>{tx('Contenu protégé. Déverrouillez le contrôle parental dans les réglages.', 'Protected content. Unlock parental controls in Settings.')}</Text></Screen>;
  return <Screen fullscreen={fullscreen}>
    <Stack.Screen options={{ headerShown: !fullscreen && !Platform.isTV, title: name, headerRight: castHeaderRight }} />
    {uri ? <AdaptiveVideoPlayer key={`${uri}:${attempt}`} mediaId={`replay:${channelId}:${start}`} mediaKind="movie" name={name} onFullscreenChange={setFullscreen} remember={false} resumeSeconds={0} uri={uri} />
      : error ? <View style={styles.failure}><Text style={styles.error}>{error}</Text><ActionButton label={tx('Réessayer', 'Try again')} onPress={() => { setError(null); setAttempt((value) => value + 1); }} /></View>
        : <ActivityIndicator color={colors.accentStrong} size="large" />}
  </Screen>;
}

const styles = StyleSheet.create({ failure: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg }, error: { color: colors.danger, fontSize: textScale.body, padding: spacing.xl, textAlign: 'center' } });
