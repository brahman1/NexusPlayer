import { useState } from 'react';
import { Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Text } from './NexusText';
import { useI18n } from '../i18n';
import { allContentThemes, contentThemeLabel, type ContentThemeId } from '../services/contentTaxonomy';
import { localizedCountryName, localizedLanguageName } from '../services/channelPresentation';
import { classificationEvidence, type LiveStation } from '../services/liveCatalog';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';
import { correctionKey } from '../services/channelDirectory';
import { colors, typography, radii } from '../theme/tokens';
import { ActionButton, FilterChip } from './NexusUI';
import { LiveModal } from './LiveCatalogUI';
import { showToast } from './Toast';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

export function LiveChannelEditor({ station, onClose, onSaved, countries = [], languages = [] }: {
  station: LiveStation; onClose: () => void; onSaved: () => void; countries?: string[]; languages?: string[];
}) {
  const { language, tx } = useI18n();
  const [name, setName] = useState(station.name);
  const [theme, setTheme] = useState<ContentThemeId>(station.theme);
  const [selectedLanguage, setLanguage] = useState(station.variants[0]?.language ?? null);
  const [country, setCountry] = useState(station.country);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [separate, setSeparate] = useState(() => {
    const first = station.variants[0];
    return first ? liveCatalogPreferences.read()[correctionKey(first.playlistId, first.id)]?.separate ?? false : false;
  });
  const save = (reset = false) => {
    if (!reset && !name.trim()) { setError(true); return; }
    setBusy(true);
    try {
      liveCatalogPreferences.save(station.variants, reset ? null : {
        name: name.trim(), theme, language: selectedLanguage, country, separate,
      });
      onSaved();
      showToast(reset ? tx('Classement automatique rétabli', 'Automatic organization restored') : tx('Chaîne personnalisée', 'Channel customized'));
    } catch { setError(true); setBusy(false); }
  };
  return <LiveModal title={tx('Personnaliser cette chaîne', 'Customize this channel')} onClose={onClose}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
      <Text style={styles.caption}>{tx('Vos choix restent sur cet appareil après actualisation de la source. Le nom original reste recherchable. Ces réglages concernent les versions de cette fiche.', 'Your choices remain on this device after source refresh. The original name stays searchable. These settings apply to this card’s versions.')}</Text>
      {station.variants[0] && <Text style={styles.caption}>{tx('Nom reçu : ', 'Original name: ')}{station.variants[0].name}{'\n'}{classificationEvidence(station.variants[0], 'name').origin === 'directory' ? tx('Nom reconnu dans le référentiel de chaînes.', 'Name recognized in the channel directory.') : classificationEvidence(station.variants[0], 'name').origin === 'personal' ? tx('Une correction personnelle est appliquée.', 'A personal correction is applied.') : tx('Nom nettoyé depuis votre source.', 'Name cleaned from your source.')}</Text>}
      <Text style={styles.label}>{tx('Nom affiché', 'Display name')}</Text>
      <TextInput accessibilityLabel={tx('Nom affiché', 'Display name')} value={name} onChangeText={setName} maxLength={120} style={styles.input} />
      <Text style={styles.label}>{tx('Univers', 'Interest')}</Text>
      <View style={styles.choices}>{[...allContentThemes(), 'other' as const].map(value => <FilterChip key={value} active={theme === value} label={contentThemeLabel(value, language)} onPress={() => setTheme(value)} />)}</View>
      <Text style={styles.label}>{tx('Langue de cette édition', 'Edition language')}</Text>
      <View style={styles.choices}><FilterChip label={tx('Non précisée', 'Unspecified')} active={!selectedLanguage} onPress={() => setLanguage(null)} />{[...new Set([selectedLanguage, ...languages, 'fr', 'en', 'ar', 'ber', 'es', 'de', 'it', 'pt', 'tr', 'hy', 'ru', 'zh', 'ja', 'ko', 'hi'].filter((v): v is string => Boolean(v)))].map(value => <FilterChip key={value} active={selectedLanguage === value} label={localizedLanguageName(value, language)} onPress={() => setLanguage(value)} />)}</View>
      <Text style={styles.label}>{tx('Pays de cette édition', 'Edition country')}</Text>
      <View style={styles.choices}><FilterChip label={tx('Non précisé', 'Unspecified')} active={!country} onPress={() => setCountry(null)} />{[...new Set([country, ...countries, 'DZ', 'FR', 'GB', 'US', 'MA', 'TN', 'CA', 'BE', 'CH', 'ES', 'DE', 'IT', 'PT', 'TR', 'AM', 'QA', 'SA', 'AE', 'EG', 'LB', 'IN', 'BR', 'AR', 'AU', 'JP', 'CN', 'KR'].filter((v): v is string => Boolean(v)))].map(value => <FilterChip key={value} active={country === value} label={localizedCountryName(value, language)} onPress={() => setCountry(value)} />)}</View>
      <FilterChip active={separate} label={tx('Séparer chaque flux de cette fiche', 'Separate every stream in this card')} onPress={() => setSeparate(value => !value)} />
      <Text style={styles.caption}>{tx('Utilisez cette option si des chaînes différentes ont été réunies par erreur. Vous pourrez corriger chaque fiche séparément.', 'Use this if different channels were grouped by mistake. You can then customize each card separately.')}</Text>
      {error && <Text accessibilityRole="alert" style={styles.error}>{tx('Vérifiez le nom ou réessayez l’enregistrement.', 'Check the name or try saving again.')}</Text>}
      <View style={styles.choices}><ActionButton disabled={busy} label={tx('Enregistrer', 'Save')} onPress={() => save()} /><ActionButton disabled={busy} variant="secondary" label={tx('Rétablir le classement automatique', 'Restore automatic organization')} onPress={() => save(true)} /></View>
    </ScrollView>
  </LiveModal>;
}
const styles = StyleSheet.create({ body: { gap: 14, paddingBottom: 30 }, choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, label: { color: colors.text, fontWeight: '800', fontSize: textScale.body }, caption: { color: colors.textMuted, lineHeight: 21 }, input: { color: colors.text, backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderWidth: 1, borderRadius: radii.md, padding: 14, minHeight: 48 }, error: { color: colors.danger } });
