import Ionicons from '@expo/vector-icons/Ionicons';
import { Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { APP_LANGUAGES, LANGUAGE_NAMES, useI18n, type AppLanguage } from '../i18n';
import { colors, overlays, radii, spacing, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import { ActionButton } from './NexusUI';
import { Text } from './NexusText';

const sizes = Platform.isTV ? typography.tv : typography.mobile;

/** Every language of the app, each in its own name; the current one holds the focus first. On a TV all of them fit at once, three per row. */
export function LanguagePicker({ visible, onChoose, onClose }: { visible: boolean; onChoose: (language: AppLanguage) => void; onClose: () => void }) {
  const { language, tx } = useI18n();
  return <Modal animationType="fade" onRequestClose={onClose} transparent visible={visible}>
    <View style={styles.backdrop}><View accessibilityViewIsModal style={styles.card}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>{tx('Langue', 'Language')}</Text>
        <ActionButton label={tx('Fermer', 'Close')} onPress={onClose} variant="secondary" />
      </View>
      <ScrollView contentContainerStyle={styles.grid}>
        {APP_LANGUAGES.map((code) => {
          const current = code === language;
          return <FocusableCard accessibilityLabel={LANGUAGE_NAMES[code]} accessibilityRole="radio" accessibilityState={{ checked: current }} autoFocus={current} key={code}
            onPress={() => onChoose(code)} style={[styles.choice, current && styles.current]}>
            <Text numberOfLines={1} style={[styles.name, current && styles.currentName]}>{LANGUAGE_NAMES[code]}</Text>
            {current && <Ionicons color={colors.accentStrong} name="checkmark-circle" size={20} />}
          </FocusableCard>;
        })}
      </ScrollView>
    </View></View>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { alignItems: 'center', backgroundColor: overlays.video, flex: 1, justifyContent: 'center', padding: spacing.lg },
  card: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderRadius: radii.lg, borderWidth: 1, gap: spacing.md, maxHeight: '90%', maxWidth: 760, padding: spacing.lg, width: '100%' },
  title: { color: colors.text, flexShrink: 1, fontSize: sizes.sectionTitle, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  choice: { alignItems: 'center', borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, flexDirection: 'row', gap: spacing.sm, ...(Platform.isTV ? { width: '32%' } : { flexBasis: 200, flexGrow: 1 }), height: Platform.isTV ? 48 : 52, justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: 0 },
  current: { borderColor: colors.accentStrong },
  name: { color: colors.text, flexShrink: 1, fontSize: sizes.body, fontWeight: '600' },
  currentName: { color: colors.accentStrong },
  header: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, justifyContent: 'space-between' },
});
