import { Platform, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';
import { colors, overlays, typography, radii } from '../theme/tokens';

/** A short line over the picture when playback moved to another copy or version of what is watched. */
export function CopyNotice({ text }: { text: string }) {
  return <View pointerEvents="none" style={styles.pill}><Text accessibilityLiveRegion="polite" style={styles.text}>{text}</Text></View>;
}

const styles = StyleSheet.create({
  pill: { position: 'absolute', top: 28, alignSelf: 'center', backgroundColor: overlays.scrimMedium, borderRadius: radii.pill, paddingHorizontal: 22, paddingVertical: 10 },
  text: { color: colors.text, fontSize: Platform.isTV ? typography.tv.sectionTitle : typography.mobile.label, fontWeight: '600' },
});
