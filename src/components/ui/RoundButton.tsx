import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';
import { directionalIconStyle } from '../../i18n';
import { touchTarget } from '../../theme/screen';
import { colors, radii } from '../../theme/tokens';
import { FocusableCard } from '../FocusableCard';
import { iconSize } from './kitStyles';

export type IconName = keyof typeof Ionicons.glyphMap;

/**
 * A round icon-only button. The label is read aloud and is required: an icon alone must still say
 * what it does. Active means "this filter or mode is on": light on grey, never amber.
 */
export function RoundButton({ icon, label, onPress, active = false, badge, testID }: { icon: IconName; label: string; onPress: () => void; active?: boolean; badge?: number; testID?: string }) {
  return <FocusableCard accessibilityLabel={badge ? `${label} (${badge})` : label} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} still style={[styles.button, active && styles.active]} testID={testID}>
    <Ionicons color={active ? colors.onSelected : colors.text} name={icon} size={iconSize} style={directionalIconStyle(icon)} />
    {badge ? <View style={styles.badge} testID="round-button-badge" /> : null}
  </FocusableCard>;
}

const styles = StyleSheet.create({
  // No padding: the card's own (24 + a 3 border on each side) is wider than the button and left the icon no room.
  button: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: radii.pill, height: touchTarget(48), justifyContent: 'center', padding: 0, width: touchTarget(48) },
  active: { backgroundColor: colors.selected },
  // A plain dot: the count is in the spoken label, the dot only says « something is on ».
  badge: { backgroundColor: colors.accent, borderRadius: radii.pill, height: 8, position: 'absolute', right: 8, top: 8, width: 8 },
});
