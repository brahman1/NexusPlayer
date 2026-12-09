import Ionicons from '@expo/vector-icons/Ionicons';
import { useScreenSize, touchTarget } from '../theme/screen';
import { useState, type PropsWithChildren, type ReactNode } from 'react';
import { FlatList, Modal, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { TVFocusGuideView } from '../platform/tv';
import { Text } from './NexusText';

import { colors, layout, radii, spacing, typography } from '../theme/tokens';
import { FocusableCard } from './FocusableCard';
import { useI18n, directionalIconStyle } from '../i18n';
import { RevealRow } from '../hooks/useFocusReveal';

export function PageHeader({ eyebrow, title, subtitle, action }: { eyebrow?: string; title: string; subtitle?: string; action?: ReactNode }) {
  const { compact } = useScreenSize();
  // A phone shows the title and its action on one line, nothing else: the content starts right under it.
  if (compact) return <View style={styles.headerCompact}><Text accessibilityRole="header" numberOfLines={1} style={[styles.title, styles.titleCompact]}>{title}</Text>{action}</View>;
  return <View style={styles.header}><View style={styles.headerText}>{eyebrow && <Text style={styles.eyebrow}>{eyebrow}</Text>}<Text style={styles.title}>{title}</Text>{subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}</View>{action && <View style={styles.headerAction}>{action}</View>}</View>;
}

export function ActionButton({ label, icon, variant = 'primary', ...props }: { label: string; icon?: keyof typeof Ionicons.glyphMap; variant?: 'primary' | 'secondary' | 'danger' } & React.ComponentProps<typeof FocusableCard>) {
  return <FocusableCard accessibilityLabel={label} accessibilityRole="button" focusedStyle={variant === 'primary' ? styles.primaryFocused : undefined} {...props} style={[styles.button, variant === 'primary' && styles.primary, variant === 'danger' && styles.danger, props.style]}>{icon && <Ionicons color={variant === 'primary' ? colors.onAccent : colors.text} name={icon} size={20} style={directionalIconStyle(icon)} />}<Text maxFontSizeMultiplier={1.35} numberOfLines={2} style={[styles.buttonText, variant === 'primary' && styles.primaryText]}>{label}</Text></FocusableCard>;
}

/** A round icon button for phone toolbars (search, filters, all titles): the label is read aloud. */
export function IconButton({ icon, label, onPress, active = false }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; active?: boolean }) {
  return <FocusableCard accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} still style={[styles.iconButton, active && styles.chipActive]}>
    <Ionicons color={active ? colors.text : colors.textMuted} name={icon} size={22} style={directionalIconStyle(icon)} />
  </FocusableCard>;
}

export function FilterChip({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  return <FocusableCard accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active }} onPress={onPress} style={[styles.chip, active && styles.chipActive]}><Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text></FocusableCard>;
}

export function StatusBanner({ kind, title, detail }: { kind: 'success' | 'warning' | 'error'; title: string; detail?: string }) {
  const color = kind === 'success' ? colors.success : kind === 'warning' ? colors.warning : colors.danger;
  return <View accessibilityRole="alert" style={[styles.banner, { borderColor: color }]}><Ionicons color={color} name={kind === 'success' ? 'checkmark-circle' : kind === 'warning' ? 'warning' : 'alert-circle'} size={22} /><View style={styles.bannerText}><Text style={styles.bannerTitle}>{title}</Text>{detail && <Text style={styles.bannerDetail}>{detail}</Text>}</View></View>;
}

export function EmptyState({ icon = 'albums-outline', title, detail, action }: { icon?: keyof typeof Ionicons.glyphMap; title: string; detail: string; action?: ReactNode }) {
  return <View style={styles.empty}><View style={styles.emptyIcon}><Ionicons color={colors.accentStrong} name={icon} size={34} /></View><Text style={styles.emptyTitle}>{title}</Text><Text style={styles.emptyDetail}>{detail}</Text>{action && <View style={styles.emptyAction}>{action}</View>}</View>;
}

export type ConfirmRequest = { title: string; message: string; confirmLabel: string; destructive?: boolean; onConfirm: () => void };

/** A confirmation in the app's own look, instead of the system alert. Cancel takes the focus first. */
export function ConfirmDialog({ request, onClose }: { request: ConfirmRequest | null; onClose: () => void }) {
  const { tx } = useI18n();
  return <Modal animationType="fade" onRequestClose={onClose} transparent visible={Boolean(request)}>
    <View style={styles.dialogBackdrop}><View accessibilityViewIsModal style={styles.dialogCard}>
      <Text accessibilityRole="header" style={styles.dialogTitle}>{request?.title}</Text>
      <Text style={styles.dialogMessage}>{request?.message}</Text>
      <View style={styles.dialogActions}>
        <ActionButton autoFocus label={tx('Annuler', 'Cancel')} onPress={onClose} variant="secondary" />
        <ActionButton label={request?.confirmLabel ?? ''} onPress={() => { const confirmed = request; onClose(); confirmed?.onConfirm(); }} variant={request?.destructive ? 'danger' : 'primary'} />
      </View>
    </View></View>
  </Modal>;
}

/** `confirm(request)` opens a ConfirmDialog; render `dialog` once in the screen. */
export function useConfirm() {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  return { confirm: setRequest, dialog: <ConfirmDialog onClose={() => setRequest(null)} request={request} /> };
}

export function LoadingSkeleton({ rows = 4 }: { rows?: number }) {
  const { tx } = useI18n();
  return <View accessibilityLabel={tx('Chargement', 'Loading')} style={styles.skeletonList}>{Array.from({ length: rows }, (_, index) => <View key={index} style={[styles.skeleton, { opacity: 1 - index * 0.12 }]} />)}</View>;
}

export function SectionTitle({ children, action }: PropsWithChildren<{ action?: ReactNode }>) {
  return <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>{children}</Text>{action && <View style={styles.sectionAction}>{action}</View>}</View>;
}

export function ContentRail<T>({ data, keyExtractor, renderItem, title, subtitle, footer }: { data: T[]; keyExtractor: (item: T) => string; renderItem: ({ item, index }: { item: T; index: number }) => ReactNode; title: string; subtitle?: string | null; footer?: ReactNode }) {
  const list = <FlatList contentContainerStyle={styles.railContent} data={data} horizontal keyExtractor={keyExtractor} ListFooterComponent={footer ? <>{footer}</> : null} renderItem={(info) => <>{renderItem(info)}</>} showsHorizontalScrollIndicator={false} />;
  // Right at the end of a row stays there: without the guard the focus jumped to a card of another row.
  return <RevealRow style={styles.rail}><SectionTitle action={subtitle ? <Text numberOfLines={1} style={styles.railSubtitle}>{subtitle}</Text> : undefined}>{title}</SectionTitle>{Platform.isTV ? <TVFocusGuideView trapFocusRight>{list}</TVFocusGuideView> : list}</RevealRow>;
}

export function Panel({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) { return <View style={[styles.panel, style]}>{children}</View>; }

const textScale = Platform.isTV ? typography.tv : typography.mobile;
const styles = StyleSheet.create({
  header: { alignItems: 'flex-end', flexDirection: 'row', gap: spacing.lg, justifyContent: 'space-between' }, headerCompact: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, justifyContent: 'space-between', minHeight: layout.touchTarget },
  headerAction: { flexShrink: 1 },
  iconButton: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: layout.touchTarget / 2, height: layout.touchTarget, justifyContent: 'center', padding: 0, width: layout.touchTarget },
  headerText: { flex: 1, minWidth: 0 }, eyebrow: { color: colors.accent, fontSize: textScale.meta, fontWeight: '700', letterSpacing: 2 },
  title: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '700', letterSpacing: -1, marginTop: spacing.xs }, titleCompact: { flexShrink: 1, fontSize: textScale.sectionTitle + 4, lineHeight: 34, marginTop: 0 },
  subtitle: { color: colors.textMuted, fontSize: textScale.body, lineHeight: 24, marginTop: spacing.sm },
  button: { alignItems: 'center', flexDirection: 'row', flexShrink: 1, gap: spacing.sm, maxWidth: '100%', minHeight: Platform.isTV ? layout.tvTargetHeight : layout.touchTarget, overflow: 'hidden', paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  primary: { backgroundColor: colors.accent }, primaryText: { color: colors.onAccent }, primaryFocused: { backgroundColor: colors.accentStrong }, danger: { backgroundColor: '#351720', borderColor: colors.danger },
  buttonText: { color: colors.text, flexShrink: 1, fontSize: textScale.body, fontWeight: '700', textAlign: 'center' },
  chip: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderWidth: 1, minHeight: touchTarget(44), minWidth: 92, paddingHorizontal: spacing.md, paddingVertical: spacing.sm }, chipActive: { backgroundColor: colors.accentSurface, borderColor: colors.accent },
  chipText: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '700' }, chipTextActive: { color: colors.text },
  banner: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderLeftWidth: 4, borderRadius: radii.md, flexDirection: 'row', gap: spacing.md, padding: spacing.md },
  bannerText: { flex: 1, minWidth: 0 }, bannerTitle: { color: colors.text, fontSize: textScale.label, fontWeight: '700' }, bannerDetail: { color: colors.textMuted, fontSize: textScale.meta, marginTop: spacing.xs },
  empty: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 280, padding: spacing.xl }, emptyIcon: { alignItems: 'center', backgroundColor: colors.accentSurface, borderColor: colors.accentDeep, borderRadius: radii.lg, borderWidth: 1, height: 72, justifyContent: 'center', marginBottom: spacing.md, width: 72 },
  emptyTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700', textAlign: 'center' }, emptyDetail: { color: colors.textMuted, fontSize: textScale.body, lineHeight: 24, marginBottom: spacing.lg, marginTop: spacing.sm, maxWidth: 560, textAlign: 'center' },
  emptyAction: { alignSelf: 'center' },
  dialogBackdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.72)', flex: 1, justifyContent: 'center', padding: spacing.lg },
  dialogCard: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderRadius: radii.lg, borderWidth: 1, gap: spacing.md, maxWidth: 640, padding: spacing.xl, width: '100%' },
  dialogTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  dialogMessage: { color: colors.textMuted, fontSize: textScale.body, lineHeight: 24 },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, justifyContent: 'flex-end', marginTop: spacing.sm },
  skeletonList: { gap: spacing.sm }, skeleton: { backgroundColor: colors.surfaceRaised, borderRadius: radii.md, height: Platform.isTV ? 76 : 64 },
  sectionHeading: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, justifyContent: 'space-between' }, sectionTitle: { color: colors.text, flexShrink: 1, fontSize: textScale.sectionTitle, fontWeight: '700' }, sectionAction: { flexShrink: 1 },
  rail: { gap: spacing.md }, railSubtitle: { color: colors.textMuted, fontSize: textScale.label }, railContent: { gap: spacing.md, paddingRight: spacing.xl }, panel: { backgroundColor: 'rgba(21,25,34,0.94)', borderColor: colors.border, borderRadius: radii.lg, borderWidth: 1, padding: spacing.lg },
});
