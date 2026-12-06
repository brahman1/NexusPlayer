import type { ErrorBoundaryProps } from 'expo-router';
import { Platform, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';
import { useI18n } from '../i18n';
import { colors, spacing, typography } from '../theme/tokens';
import { PrimaryButton } from './PrimaryButton';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

// Do not render error.message: native failures can include credential URLs.
export function RouteError({ retry }: ErrorBoundaryProps) {
  const { tx } = useI18n();
  return <View accessibilityRole="alert" style={styles.screen}>
    <Text style={styles.title}>{tx('Cet écran ne peut pas être affiché', 'This screen could not be displayed')}</Text>
    <Text style={styles.message}>{tx('Vos sources et vos favoris sont conservés. Réessayez pour rouvrir cet écran.', 'Your sources and favorites are preserved. Try opening this screen again.')}</Text>
    <PrimaryButton autoFocus label={tx('Réessayer', 'Try again')} onPress={() => { void retry().catch(() => undefined); }} />
  </View>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center', padding: spacing.xl, gap: spacing.lg },
  title: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '800', textAlign: 'center' },
  message: { color: colors.textMuted, fontSize: textScale.body, lineHeight: 24, textAlign: 'center', maxWidth: 520 },
});
