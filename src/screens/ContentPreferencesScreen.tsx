import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Text } from '../components/NexusText';
import { ActionButton, FilterChip, PageHeader, Panel } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { useI18n } from '../i18n';
import { ContentPreferencesRepository, type ContentFacet } from '../repositories/ContentPreferencesRepository';
import { localizedCountryName, localizedLanguageName } from '../services/channelPresentation';
import { allContentThemes, contentThemeLabel } from '../services/contentTaxonomy';
import { experience } from '../storage/experience';
import { WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { preferences } from '../storage/preferences';
import { invalidateCatalogData } from '../services/catalogInvalidation';
import { colors, spacing, typography, radii } from '../theme/tokens';
const textScale = Platform.isTV ? typography.tv : typography.mobile;

const COMMON_LANGUAGES = ['fr', 'en', 'ar', 'es', 'pt', 'de', 'it', 'tr', 'ru', 'hi'];
const COMMON_COUNTRIES = ['FR', 'DZ', 'MA', 'TN', 'GB', 'US', 'CA', 'BE', 'CH', 'ES', 'PT', 'DE', 'IT', 'TR'];
const toggle = (values: string[], value: string) => values.includes(value) ? values.filter((item) => item !== value) : [...values, value];

export function ContentPreferencesScreen() {
  const { language, tx } = useI18n();
  const router = useRouter();
  const [choices, setChoices] = useState(experience.get);
  const [countries, setCountries] = useState<ContentFacet[]>([]);
  const [languages, setLanguages] = useState<ContentFacet[]>([]);
  const [regionSearch, setRegionSearch] = useState('');
  const [showRaw, setShowRaw] = useState(preferences.getShowRawCategories);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    const repo = new ContentPreferencesRepository();
    void Promise.all([repo.countries(), repo.languages()]).then(([regions, tongues]) => {
      if (active) { setCountries(regions); setLanguages(tongues); }
    }).catch(() => { /* Preferences remain editable even before importing a source. */ });
    return () => { active = false; };
  }, []);
  const update = (changes: Partial<typeof choices>) => setChoices(experience.set(changes));
  const languageCodes = [...new Set([...COMMON_LANGUAGES, ...choices.liveLanguages, ...choices.audioLanguages.filter((code) => code !== 'original'), ...languages.map((item) => item.code)])];
  const countryCodes = [...new Set([...choices.countries, ...COMMON_COUNTRIES, ...countries.map((item) => item.code)])]
    .filter((code) => `${code} ${localizedCountryName(code, language)}`.toLocaleLowerCase().includes(regionSearch.toLocaleLowerCase()));
  const languageChips = (values: string[], onToggle: (code: string) => void) => <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>{languageCodes.map((code) => <FilterChip key={code} active={values.includes(code)} label={localizedLanguageName(code, language)} onPress={() => onToggle(code)} />)}</ScrollView>;
  return <Screen navigation><ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
    <PageHeader eyebrow={tx('VOTRE EXPÉRIENCE', 'YOUR EXPERIENCE')} title={tx('Mon univers', 'My world')} subtitle={tx('Quelques choix suffisent. Vous pouvez passer cette étape : tout le catalogue reste accessible, où que vous voyagiez.', 'A few choices are enough. You can skip this step: the full catalog stays available, wherever you travel.')} />
    <Panel><Text style={styles.title}>{tx('1 · Ce que vous aimez', '1 · What you enjoy')}</Text><View style={styles.themes}>{allContentThemes().map((theme) => <FilterChip active={choices.themes.includes(theme)} key={theme} label={contentThemeLabel(theme, language)} onPress={() => update({ themes: toggle(choices.themes, theme) })} />)}</View></Panel>
    <Panel><Text style={styles.title}>{tx('2 · Télévision et commentaires sportifs', '2 · TV and sports commentary')}</Text><Text style={styles.detail}>{tx('Choisissez plusieurs langues. La langue de l’interface reste indépendante.', 'Choose multiple languages. Your interface language remains independent.')}</Text>{languageChips(choices.liveLanguages, (code) => update({ liveLanguages: toggle(choices.liveLanguages, code) }))}</Panel>
    <Panel><Text style={styles.title}>{tx('3 · Films et séries', '3 · Movies and series')}</Text><Text style={styles.detail}>{tx('Audio souhaité — appliqué seulement si une piste correspondante est détectée.', 'Preferred audio — applied only when a matching track is detected.')}</Text><View style={styles.themes}><FilterChip active={choices.audioLanguages.includes('original')} label={tx('Version originale / par défaut', 'Original / default audio')} onPress={() => update({ audioLanguages: ['original'] })} /></View>{languageChips(choices.audioLanguages, (code) => update({ audioLanguages: [code, ...choices.audioLanguages.filter((item) => item !== code && item !== 'original')] }))}<Text style={styles.detail}>{tx('Sous-titres souhaités', 'Preferred subtitles')}</Text><ScrollView horizontal contentContainerStyle={styles.chips}><FilterChip active={choices.subtitleLanguage === 'off'} label={tx('Désactivés', 'Off')} onPress={() => update({ subtitleLanguage: 'off' })} />{languageCodes.map((code) => <FilterChip key={code} active={choices.subtitleLanguage === code} label={localizedLanguageName(code, language)} onPress={() => update({ subtitleLanguage: code })} />)}</ScrollView><Text style={styles.detail}>{tx('Une piste absente du flux ne peut pas être créée par l’application.', 'The app cannot create a track missing from the stream.')}</Text></Panel>
    <Panel><Text style={styles.title}>{tx('4 · Vos régions d’intérêt', '4 · Your regions of interest')}</Text><Text style={styles.detail}>{tx('Ce sont vos affinités, pas votre position GPS. Elles ne changent pas automatiquement en voyage.', 'These are your interests, not your GPS location. They do not automatically change when you travel.')}</Text><TextInput accessibilityLabel={tx('Rechercher un pays', 'Search countries')} value={regionSearch} onChangeText={setRegionSearch} placeholder={tx('Rechercher un pays…', 'Search countries…')} placeholderTextColor={colors.textMuted} style={styles.input} /><ScrollView horizontal contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">{countryCodes.map((code) => <FilterChip active={choices.countries.includes(code)} key={code} label={localizedCountryName(code, language)} onPress={() => update({ countries: toggle(choices.countries, code) })} />)}</ScrollView></Panel>
    <Panel><Text style={styles.title}>{tx('Connexion et confidentialité', 'Connection and privacy')}</Text><View style={styles.themes}>{(['auto', 'saver', 'best'] as const).map((mode) => <FilterChip key={mode} active={choices.dataMode === mode} label={mode === 'auto' ? tx('Automatique', 'Automatic') : mode === 'saver' ? tx('Économiser les données', 'Save data') : tx('Meilleure qualité', 'Best quality')} onPress={() => update({ dataMode: mode })} />)}</View><Text style={styles.detail}>{tx('Seules les variantes disponibles sont utilisées. Aucun transcodage n’est effectué.', 'Only available variants are used. No transcoding is performed.')}</Text>{!Platform.isTV && <View style={styles.themes}><FilterChip active={choices.guideOnMobileData} label={choices.guideOnMobileData ? tx('Guide TV aussi sur données mobiles', 'TV guide on mobile data too') : tx('Guide TV en Wi-Fi uniquement', 'TV guide on Wi-Fi only')} onPress={() => update({ guideOnMobileData: !choices.guideOnMobileData })} /></View>}<View style={styles.actions}><ActionButton variant="secondary" label={choices.learnFromHistory ? tx('Apprentissage local activé', 'Local learning enabled') : tx('Apprentissage local désactivé', 'Local learning disabled')} onPress={() => update({ learnFromHistory: !choices.learnFromHistory })} /><ActionButton variant="secondary" label={tx('Effacer l’apprentissage', 'Clear learning')} onPress={() => { experience.clearLearning(); void new WatchProgressRepository().clearHistory().then(invalidateCatalogData).catch(() => undefined); setNotice(tx('Habitudes, recherches récentes et suggestions écartées effacées. Favoris et reprises conservés.', 'Viewing signals, recent searches and dismissed suggestions cleared. Favorites and resume points preserved.')); }} /></View><Text style={styles.detail}>{tx('Les signaux restent sur cet appareil, séparés des positions de reprise.', 'Signals stay on this device, separate from resume positions.')}</Text></Panel>
    <Panel><Text style={styles.title}>{tx('Options du catalogue', 'Catalog options')}</Text><View style={styles.actions}><ActionButton variant="secondary" label={showRaw ? tx('Dossiers fournisseur affichés', 'Provider folders shown') : tx('Collections simplifiées', 'Simplified collections')} onPress={() => { preferences.setShowRawCategories(!showRaw); setShowRaw(!showRaw); invalidateCatalogData(); }} /><ActionButton variant="secondary" label={tx('Réinitialiser mes choix', 'Reset my choices')} onPress={() => { experience.reset(); setChoices(experience.get()); }} /></View></Panel>
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}
    <View style={styles.actions}><ActionButton icon="checkmark" label={tx('Découvrir mon univers', 'Discover my world')} onPress={() => { update({ completed: true }); router.replace('/(tabs)'); }} /><ActionButton variant="secondary" label={tx('Plus tard', 'Later')} onPress={() => router.replace('/(tabs)')} /></View>
  </ScrollView></Screen>;
}
const styles = StyleSheet.create({
  container: { gap: spacing.lg, padding: spacing.lg, paddingBottom: 112, alignSelf: 'center', width: '100%', maxWidth: 1200 },
  title: { color: colors.text, fontSize: textScale.body, fontWeight: '700' }, detail: { color: colors.textMuted, fontSize: textScale.label, lineHeight: 21, marginVertical: 8 },
  themes: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }, chips: { gap: 8, paddingVertical: 8, paddingHorizontal: 3 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 10 }, notice: { color: colors.accent, fontSize: textScale.label },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, padding: 12, color: colors.text, minHeight: 48 },
});
