import { Platform, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';
import { ActionButton } from './NexusUI';
import { useI18n } from '../i18n';
import type { PlaybackProblem } from '../services/playerDiagnostics';
import { colors, overlays, spacing, typography } from '../theme/tokens';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

/**
 * Shown over the picture once every version of a channel failed: why, in the viewer's words, and what
 * to do next. `problem` is null while the cause is being checked with the provider.
 */
export function LiveFailurePanel({ problem, onRetry, onNext, onBack }: { problem: PlaybackProblem | null; onRetry: () => void; onNext?: () => void; onBack: () => void }) {
  const { tx } = useI18n();
  return <View accessibilityRole="alert" style={styles.panel}>
    <View style={styles.card}>
      <Text style={styles.title}>{problem?.title ?? tx('La chaîne ne démarre pas', 'The channel does not start')}</Text>
      <Text style={styles.detail}>{problem?.detail ?? tx('Vérification auprès de votre fournisseur…', 'Checking with your provider…')}</Text>
      <View style={styles.actions}>
        <ActionButton autoFocus icon="refresh" label={tx('Réessayer', 'Try again')} onPress={onRetry} />
        {onNext && <ActionButton icon="play-skip-forward" label={tx('Chaîne suivante', 'Next channel')} onPress={onNext} variant="secondary" />}
        <ActionButton icon="chevron-back" label={tx('Retour', 'Back')} onPress={onBack} variant="secondary" />
      </View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  panel: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', backgroundColor: overlays.scrim, justifyContent: 'center', padding: spacing.lg },
  card: { gap: spacing.md, maxWidth: 820, width: '100%' },
  title: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '700' },
  detail: { color: colors.textMuted, fontSize: textScale.body, lineHeight: Platform.isTV ? 34 : 24 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.sm },
});
