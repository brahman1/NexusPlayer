import { forwardRef } from 'react';
import { Platform, StyleSheet, Text as NativeText, type TextProps, type TextStyle } from 'react-native';

import { colors, typography } from '../theme/tokens';
import { useAppTextScale } from '../theme/textScale';

// Inter is linked into the app (expo-font plugin, app.json). Android groups its weights in one family;
// iOS knows each weight by its own name, so the weight picks the file there.
const IOS_FACES = { 400: 'Inter-Regular', 500: 'Inter-Medium', 600: 'Inter-SemiBold', 700: 'Inter-Bold' } as const;

function weightOf(value: TextStyle['fontWeight']): 400 | 500 | 600 | 700 {
  const weight = value === 'bold' ? 700 : value === 'normal' || value == null ? 400 : Number(value);
  return weight >= 700 ? 700 : weight >= 600 ? 600 : weight >= 500 ? 500 : 400;
}

/** The Inter face for a weight, for native headers and other places that take a text style. */
export function fontFor(fontWeight: TextStyle['fontWeight']): Pick<TextStyle, 'fontFamily' | 'fontWeight'> {
  const weight = weightOf(fontWeight);
  return { fontFamily: Platform.OS === 'ios' ? IOS_FACES[weight] : 'Inter', fontWeight: String(weight) as TextStyle['fontWeight'] };
}

/** React Native's Text, set in Inter. A style that names its own font family keeps it. */
// The size chosen in Réglages (100 to 135 %) multiplies every text, on top of the system's own setting.
export const Text = forwardRef<NativeText, TextProps>(function Text({ style, ...props }, ref) {
  const flat = StyleSheet.flatten(style) ?? {};
  const scale = useAppTextScale();
  const larger = scale !== 1 && flat.fontSize ? { fontSize: Math.round(flat.fontSize * scale), ...(flat.lineHeight ? { lineHeight: Math.round(flat.lineHeight * scale) } : null) } : null;
  return <NativeText ref={ref} {...props} style={[style, flat.fontFamily ? null : fontFor(flat.fontWeight), larger]} />;
});

const scale = Platform.isTV ? typography.tv : typography.mobile;

export const textVariants = StyleSheet.create({
  display: { color: colors.text, fontSize: scale.display, lineHeight: Math.round(scale.display * 1.15), letterSpacing: -0.5, fontWeight: '700' },
  title: { color: colors.text, fontSize: scale.pageTitle, lineHeight: Math.round(scale.pageTitle * 1.2), fontWeight: '700' },
  heading: { color: colors.text, fontSize: scale.sectionTitle, lineHeight: Math.round(scale.sectionTitle * 1.3), fontWeight: '600' },
  body: { color: colors.text, fontSize: scale.body, lineHeight: Math.round(scale.body * 1.5), fontWeight: '400' },
  label: { color: colors.text, fontSize: scale.label, lineHeight: Math.round(scale.label * 1.35), fontWeight: '500' },
  caption: { color: colors.textMuted, fontSize: scale.meta, lineHeight: Math.round(scale.meta * 1.35), fontWeight: '400' },
});

export type TextVariant = keyof typeof textVariants;

/** Text from the type scale: one of six sizes, the same on every screen of a kind of device. */
export const NexusText = forwardRef<NativeText, TextProps & { variant?: TextVariant; muted?: boolean }>(function NexusText({ variant = 'body', muted, style, ...props }, ref) {
  return <Text ref={ref} {...props} style={[textVariants[variant], muted && { color: colors.textMuted }, style]} />;
});
