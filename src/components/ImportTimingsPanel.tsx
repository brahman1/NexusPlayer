import { Platform, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';
import { Panel } from './NexusUI';
import { useI18n } from '../i18n';
import { importKindLabel, importStepLabel, seconds, useImportTimings } from '../services/importTimings';
import { colors, spacing, typography } from '../theme/tokens';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

/**
 * How long each step of the last import or refresh took: the step's own duration, and when it ended
 * counted from the start (from « Continuer » for a first import). Steps that run side by side (the
 * guide and the classification) overlap, so their durations do not add up.
 */
export function ImportTimingsPanel() {
  const { tx, language } = useI18n();
  const timings = useImportTimings();
  if (!timings) return null;
  const started = new Date(timings.startedAt).toLocaleString(language, { dateStyle: 'short', timeStyle: 'short' });
  return (
    <Panel style={styles.panel}>
      <Text style={styles.title}>{importKindLabel(timings.kind, tx)}</Text>
      <Text style={styles.caption}>{tx(`Commencé le ${started}. « Fin » compte depuis le début.`, `Started ${started}. “End” counts from the start.`)}</Text>
      {timings.steps.length ? (
        <View style={styles.table}>
          <View style={styles.row}>
            <Text style={[styles.step, styles.head]}>{tx('Étape', 'Step')}</Text>
            <Text style={[styles.number, styles.head]}>{tx('Durée', 'Duration')}</Text>
            <Text style={[styles.number, styles.head]}>{tx('Fin', 'End')}</Text>
          </View>
          {timings.steps.map((step, index) => (
            <View key={`${step.name}-${index}`} style={styles.row}>
              <Text style={styles.step}>{importStepLabel(step.name, tx)}</Text>
              <Text style={styles.number}>{seconds(step.ms)}</Text>
              <Text style={styles.number}>{seconds(step.at)}</Text>
            </View>
          ))}
        </View>
      ) : <Text style={styles.caption}>{tx('En cours : les étapes s’affichent quand elles finissent.', 'In progress: steps show up as they finish.')}</Text>}
    </Panel>
  );
}

const styles = StyleSheet.create({
  panel: { gap: spacing.sm, maxWidth: 1040 },
  title: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  caption: { color: colors.textMuted, fontSize: textScale.meta },
  table: { gap: 6, marginTop: spacing.xs },
  row: { alignItems: 'center', flexDirection: 'row', gap: spacing.md },
  head: { color: colors.textMuted, fontWeight: '700' },
  step: { color: colors.text, flex: 1, fontSize: textScale.label },
  number: { color: colors.text, fontSize: textScale.label, fontVariant: ['tabular-nums'], minWidth: 72, textAlign: 'right' },
});
