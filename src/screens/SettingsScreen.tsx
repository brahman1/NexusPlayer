import Ionicons from '@expo/vector-icons/Ionicons';
import { type Href, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../components/NexusText';
import { FocusableCard } from '../components/FocusableCard';
import { PageHeader } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { LANGUAGE_NAMES, useI18n, directionalIconStyle, type AppLanguage } from '../i18n';
import { LanguagePicker } from '../components/LanguagePicker';
import { applyLanguageDirection } from '../platform/direction';
import { preferences, type AutoSyncIntervalHours } from '../storage/preferences';
import { colors, layout, spacing, typography } from '../theme/tokens';
import { configuredSubscriptionClient } from '../services/subscriptionClient';
import { CatalogTools } from '../components/CatalogTools';
const sizes = Platform.isTV ? typography.tv : typography.mobile;

export function SettingsScreen() {
  const router = useRouter();
  const { language, setLanguage, tx } = useI18n();
  const { width } = useWindowDimensions();
  const compact = !Platform.isTV && width < 600;
  const [contrast, setContrast] = useState(preferences.getHighContrast());
  const [catalogTools,setCatalogTools] = useState(false);
  const [motion, setMotion] = useState(preferences.getReduceMotion());
  const [textScale, setTextScale] = useState(preferences.getTextScale());
  const [subtitleSize, setSubtitleSize] = useState(preferences.getSubtitleSize());
  const [syncInterval, setSyncInterval] = useState(preferences.getAutoSyncIntervalHours());
  const [contentPreferenceCount, setContentPreferenceCount] = useState(() => preferences.getPreferredCountries().length + preferences.getPreferredLanguages().length + preferences.getPreferredThemes().length);
  useFocusEffect(useCallback(() => { setContentPreferenceCount(preferences.getPreferredCountries().length + preferences.getPreferredLanguages().length + preferences.getPreferredThemes().length); }, []));
  const toggleContrast = () => { const value = !contrast; setContrast(value); preferences.setHighContrast(value); };
  const toggleMotion = () => { const value = !motion; setMotion(value); preferences.setReduceMotion(value); };
  const cycleText = () => { const value = textScale >= 1.25 ? 1 : textScale + 0.25; setTextScale(value); preferences.setTextScale(value); };
  const cycleSubtitles = () => { const value = subtitleSize >= 1.5 ? 1 : subtitleSize + 0.25; setSubtitleSize(value); preferences.setSubtitleSize(value); };
  const cycleSyncInterval = () => {
    const values: AutoSyncIntervalHours[] = [0, 1, 6, 12, 24];
    const value = values[(values.indexOf(syncInterval) + 1) % values.length]!;
    setSyncInterval(value);
    preferences.setAutoSyncIntervalHours(value);
  };
  const [choosingLanguage, setChoosingLanguage] = useState(false);
  const chooseLanguage = (value: AppLanguage) => {
    setChoosingLanguage(false);
    preferences.setLanguage(value);
    setLanguage(value);
    void applyLanguageDirection(value);
  };
  const syncLabel = syncInterval === 0 ? tx('Manuelle', 'Manual') : tx(`Toutes les ${syncInterval} h`, `Every ${syncInterval} hours`);
  type Row = { title: string; detail: string; value: string; icon: keyof typeof Ionicons.glyphMap; action: () => void };
  const on = (value: boolean) => value ? tx('Activé', 'On') : tx('Désactivé', 'Off');
  const sections: { title: string; rows: Row[] }[] = [
    { title: tx('Général', 'General'), rows: [
      ...(configuredSubscriptionClient() ? [{ title: tx('Compte et abonnement', 'Account & subscription'), detail: tx('Forfait, appareils et connexion', 'Plan, devices and sign-in'), value: '', icon: 'person-circle-outline' as const, action: () => router.push('/account' as Href) }] : []),
      { title: tx('Langue', 'Language'), detail: tx('Langue de l’application et des pistes proposées en premier', 'Language of the app and of the tracks offered first'), value: LANGUAGE_NAMES[language], icon: 'language-outline', action: () => setChoosingLanguage(true) },
    ] },
    { title: tx('Contenu', 'Content'), rows: [
      { title: tx('Mon univers', 'My world'), detail: tx('Pays, langues et thèmes mis en avant', 'Countries, languages and themes put first'), value: contentPreferenceCount ? tx(`${contentPreferenceCount} choix`, `${contentPreferenceCount} selected`) : tx('Tout afficher', 'Show all'), icon: 'sparkles-outline', action: () => router.push('/(tabs)/content-preferences' as Href) },
      { title: tx('Catalogue et contrôle parental', 'Catalog and parental controls'), detail: tx('Classement, contenus masqués et diagnostic', 'Organization, hidden content and diagnostics'), value: '', icon: 'shield-half-outline', action: () => setCatalogTools(true) },
      { title: tx('Actualisation des sources', 'Source refresh'), detail: tx('Mise à jour automatique des chaînes, films et du guide', 'Automatic update of channels, movies and the guide'), value: syncLabel, icon: 'refresh-outline', action: cycleSyncInterval },
    ] },
    { title: tx('Affichage et accessibilité', 'Display and accessibility'), rows: [
      { title: tx('Taille du texte', 'Text size'), detail: tx('Agrandit les textes de l’application', 'Enlarges the app’s text'), value: `${Math.round(textScale * 100)} %`, icon: 'text-outline', action: cycleText },
      { title: tx('Taille des sous-titres', 'Subtitle size'), detail: tx('Pendant la lecture des films et séries', 'While playing movies and series'), value: `${Math.round(subtitleSize * 100)} %`, icon: 'chatbox-ellipses-outline', action: cycleSubtitles },
      { title: tx('Contraste renforcé', 'High contrast'), detail: tx('Bordures et textes plus marqués', 'Stronger borders and text'), value: on(contrast), icon: 'contrast-outline', action: toggleContrast },
      { title: tx('Réduire les animations', 'Reduce motion'), detail: tx('Pas d’agrandissement ni de fondu au focus', 'No zoom or fade on focus'), value: on(motion), icon: 'pause-circle-outline', action: toggleMotion },
    ] },
    { title: tx('À propos', 'About'), rows: [
      { title: tx('Confidentialité et mentions légales', 'Privacy and legal'), detail: tx('Politique, conditions et licences', 'Policy, terms and licenses'), value: '', icon: 'document-text-outline', action: () => router.push('/legal' as Href) },
    ] },
  ];
  return <Screen navigation><ScrollView contentContainerStyle={[styles.container, { paddingHorizontal: compact ? layout.phoneGutter : spacing.xl }]}>
    <PageHeader title={tx('Réglages', 'Settings')} subtitle={tx('Langue, contenu, affichage et accessibilité.', 'Language, content, display and accessibility.')} />
    {sections.map((section, sectionIndex) => <View key={section.title} style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{section.title}</Text>
      <View style={styles.list}>{section.rows.map((row, rowIndex) => <FocusableCard accessibilityLabel={[row.title, row.value, row.detail].filter(Boolean).join(', ')} accessibilityRole="button" autoFocus={sectionIndex === 0 && rowIndex === 0} key={row.title} onPress={row.action} still style={styles.row}>
        <Ionicons color={colors.accent} name={row.icon} size={24} />
        <View style={styles.rowText}><Text style={styles.title}>{row.title}</Text><Text numberOfLines={2} style={styles.detail}>{row.detail}</Text></View>
        {row.value ? <Text style={styles.value}>{row.value}</Text> : <Ionicons color={colors.textMuted} name="chevron-forward" size={22} style={directionalIconStyle('chevron-forward')} />}
      </FocusableCard>)}</View>
    </View>)}
  </ScrollView>{catalogTools && <CatalogTools kind="movie" onApply={()=>undefined} onClose={()=>setCatalogTools(false)} />}
    <LanguagePicker onChoose={chooseLanguage} onClose={() => setChoosingLanguage(false)} visible={choosingLanguage} /></Screen>;
}
const styles = StyleSheet.create({
  container: { gap: spacing.xl, paddingBottom: 96, paddingTop: Platform.isTV ? layout.tvSafeAreaVertical : spacing.md },
  section: { gap: spacing.sm, maxWidth: 880 },
  sectionTitle: { color: colors.textMuted, fontSize: sizes.label, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  list: { gap: spacing.xs },
  row: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, minHeight: Platform.isTV ? 72 : 68, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  rowText: { flex: 1, minWidth: 0 },
  title: { color: colors.text, fontSize: sizes.body, fontWeight: '600' },
  detail: { color: colors.textMuted, fontSize: sizes.meta, marginTop: 2 },
  value: { color: colors.accentStrong, flexShrink: 0, fontSize: sizes.label, fontWeight: '700', textAlign: 'right' },
});

