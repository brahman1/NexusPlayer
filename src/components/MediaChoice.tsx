import { Ionicons } from '@expo/vector-icons';
import { Platform, StyleSheet, View } from 'react-native';
import { FocusableCard } from './FocusableCard';
import { Text } from './NexusText';
import { useI18n } from '../i18n';
import { mediaAdvice } from '../services/mediaAdvice';
import type { MediaChoice as Choice } from '../storage/mediaPlan';
import { colors, radii, spacing, typography } from '../theme/tokens';

const textScale = Platform.isTV ? typography.tv : typography.mobile;
type Option = Exclude<Choice, 'loaded' | 'ask'>;

/**
 * « Films and series? » in three answers: now, tonight, or only live TV. The one advised for this device
 * is in amber and has the focus, and stays amber when focused (the shared focused surface would hide its dark text);
 * each says in one line what it means.
 */
export function MediaChoiceOptions({ onChoose, include = ['now', 'tonight', 'off'] }: { onChoose: (choice: Option) => void; include?: readonly Option[] }) {
  const { tx } = useI18n();
  const { advised } = mediaAdvice();
  const options: Record<Option, { icon: keyof typeof Ionicons.glyphMap; title: string; detail: string }> = {
    now: { icon: 'download-outline', title: tx('Charger maintenant', 'Load now'), detail: tx('Pendant que vous regardez le direct.', 'While you watch live TV.') },
    tonight: { icon: 'moon-outline', title: tx('Cette nuit', 'Tonight'), detail: tx('À partir de 3 h, dès que l’app est ouverte.', 'From 3 a.m., as soon as the app is open.') },
    off: { icon: 'tv-outline', title: tx('Seulement le direct', 'Live TV only'), detail: tx('Vous pourrez les charger plus tard dans Films & Séries ou Sources.', 'You can load them later from Movies & Series or Sources.') },
  };
  const reason = Platform.isTV ? tx('Conseillé sur une TV', 'Advised on a TV') : tx('Conseillé sur téléphone : moins de batterie et de données', 'Advised on a phone: less battery and data');
  return <View style={styles.options}>
    {include.map((key) => {
      const option = options[key], isAdvised = key === advised;
      return <FocusableCard accessibilityLabel={`${option.title}. ${option.detail}${isAdvised ? ` ${reason}` : ''}`} accessibilityRole="button" autoFocus={isAdvised} key={key}
        focusedStyle={isAdvised ? styles.advised : undefined} onPress={() => onChoose(key)} style={[styles.option, isAdvised && styles.advised]} testID={`media-choice-${key}`}>
        <Ionicons color={isAdvised ? colors.onAccent : colors.text} name={option.icon} size={24} />
        <View style={styles.texts}>
          <Text style={[styles.title, isAdvised && styles.onAdvised]}>{option.title}</Text>
          <Text style={[styles.detail, isAdvised && styles.onAdvised]}>{isAdvised ? `${option.detail} ${reason}.` : option.detail}</Text>
        </View>
      </FocusableCard>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  options: { gap: spacing.sm, maxWidth: 760 },
  option: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.md, flexDirection: 'row', gap: spacing.md, minHeight: 64, padding: spacing.md },
  advised: { backgroundColor: colors.accent },
  texts: { flex: 1, gap: spacing.xs },
  title: { color: colors.text, fontSize: textScale.body, fontWeight: '700' },
  detail: { color: colors.textMuted, fontSize: textScale.meta, lineHeight: 18 },
  onAdvised: { color: colors.onAccent },
});
