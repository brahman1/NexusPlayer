import { type Href, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/NexusText';
import { ActionButton, FilterChip } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { useI18n, localeOf } from '../i18n';
import { ContentPreferencesRepository, type ContentFacet } from '../repositories/ContentPreferencesRepository';
import { LiveCatalogRepository } from '../repositories/LiveCatalogRepository';
import { deviceCountry, localizedCountryName, localizedLanguageName } from '../services/channelPresentation';
import { allContentThemes, contentThemeLabel } from '../services/contentTaxonomy';
import { describeImportActivity, importActivity, useImportActivity } from '../services/importActivity';
import { useCatalogOrganizing } from '../services/catalogOrganizing';
import { experience } from '../storage/experience';
import { sourceAwaitingMedia } from './ReadyScreen';
import { colors, spacing, typography } from '../theme/tokens';

const textScale = Platform.isTV ? typography.tv : typography.mobile;
/** Enough to recognise oneself without scrolling through 80 countries: the rest stays in Settings. */
const FACETS_SHOWN = 12;
const toggle = (values: string[], value: string) => values.includes(value) ? values.filter((item) => item !== value) : [...values, value];

/** The facets most present in the catalog, those already chosen first so a choice never disappears. */
export function topFacets(facets: ContentFacet[], chosen: string[], limit = FACETS_SHOWN) {
  const counts = new Map(facets.map((facet) => [facet.code, facet.count]));
  const codes = [...new Set([...chosen, ...facets.map((facet) => facet.code)])].slice(0, Math.max(limit, chosen.length));
  return codes.map((code) => ({ code, count: counts.get(code) ?? 0 }));
}

/**
 * « Mon univers » in three choices, right after the first source: the languages of the channels, the
 * countries and what the viewer likes. Each is one press of OK when the suggestion fits, and can be
 * skipped; the catalog shows them first and keeps the rest. It runs while films and series import.
 */
export function WelcomeWorldScreen() {
  const { language, tx } = useI18n();
  const router = useRouter();
  const activity = useImportActivity();
  const organizing = useCatalogOrganizing();
  const [step, setStep] = useState(0);
  const [choices] = useState(experience.get);
  const [languages, setLanguages] = useState(() => choices.liveLanguages.length ? choices.liveLanguages : [language]);
  // The device's country is suggested, one press to remove: a French-speaking viewer may be Belgian, an
  // Arabic-speaking one Algerian. The app's language alone says nothing of it.
  const [countries, setCountries] = useState(() => { if (choices.countries.length) return choices.countries; const region = deviceCountry(); return region ? [region] : []; });
  const [themes, setThemes] = useState(choices.themes);
  const [facets, setFacets] = useState<{ languages: ContentFacet[]; countries: ContentFacet[] }>({ languages: [], countries: [] });
  // The home screen needs the channel catalog: it is built while the viewer answers.
  useEffect(() => { void new LiveCatalogRepository().load().catch(() => undefined); }, []);
  useEffect(() => {
    let active = true;
    const repository = new ContentPreferencesRepository();
    void Promise.all([repository.languages(), repository.countries()])
      .then(([tongues, regions]) => { if (active) setFacets({ languages: tongues, countries: regions }); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  const finish = (chosenThemes = themes) => {
    experience.set({ liveLanguages: languages, countries, themes: chosenThemes, completed: true });
    // A source waiting for the question on films and series: « C'est prêt » asks it. Otherwise films and
    // series still on their way leave the channels as what can be watched now.
    const watch = () => importActivity.get() ? '/(tabs)/live' as const : '/(tabs)' as const;
    void sourceAwaitingMedia().then((source) => router.replace(source ? `/ready?playlist=${source.id}` as Href : watch()))
      .catch(() => router.replace(watch()));
  };
  const next = () => (step < 2 ? setStep(step + 1) : finish());
  // « Passer » leaves this question unanswered: what it suggested is not kept.
  const skip = () => {
    if (step === 0) setLanguages([]);
    if (step === 1) setCountries([]);
    if (step < 2) setStep(step + 1);
    else finish([]);
  };
  const count = (value: number) => value ? ` · ${value.toLocaleString(localeOf(language))}` : '';
  const pages = [
    {
      title: tx('Dans quelles langues regardez-vous la télé ?', 'Which languages do you watch TV in?'),
      chips: topFacets(facets.languages, languages).map(({ code, count: total }) => ({ key: code, label: `${localizedLanguageName(code, language)}${count(total)}`, active: languages.includes(code), onPress: () => setLanguages(toggle(languages, code)) })),
    },
    {
      title: tx('Quels pays vous intéressent ?', 'Which countries interest you?'),
      chips: topFacets(facets.countries, countries).map(({ code, count: total }) => ({ key: code, label: `${localizedCountryName(code, language)}${count(total)}`, active: countries.includes(code), onPress: () => setCountries(toggle(countries, code)) })),
    },
    {
      title: tx('Qu’aimez-vous regarder ?', 'What do you like to watch?'),
      chips: allContentThemes().map((theme) => ({ key: theme, label: contentThemeLabel(theme, language), active: themes.includes(theme), onPress: () => setThemes(toggle(themes, theme)) })),
    },
  ];
  const page = pages[step]!;
  // Once films and series are imported, they are still being ranked: said too, rather than nothing.
  const importing = describeImportActivity(activity, language, tx) ?? (organizing ? tx('Films et séries en cours de classement…', 'Sorting movies and series…') : null);
  return <Screen>
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.eyebrow}>{tx(`Mon univers · ${step + 1}/3`, `My world · ${step + 1}/3`)}</Text>
      <Text style={styles.title}>{page.title}</Text>
      <Text style={styles.subtitle}>{tx('Vos choix passent en premier dans l’application. Le reste du catalogue reste accessible, et tout se change plus tard dans Réglages.', 'Your choices come first in the app. The rest of the catalog stays available, and everything can be changed later in Settings.')}</Text>
      <View style={styles.chips}>{page.chips.map((chip) => <FilterChip key={chip.key} active={chip.active} label={chip.label} onPress={chip.onPress} />)}</View>
      {page.chips.length === 0 && <Text style={styles.subtitle}>{tx('Chargement des chaînes…', 'Loading channels…')}</Text>}
      <View style={styles.actions}>
        <ActionButton key={step} autoFocus icon={step < 2 ? 'arrow-forward' : 'play'} label={step < 2 ? tx('Continuer', 'Continue') : tx('Commencer à regarder', 'Start watching')} onPress={next} />
        <ActionButton variant="secondary" label={step < 2 ? tx('Passer cette question', 'Skip this question') : tx('Commencer sans centres d’intérêt', 'Start without interests')} onPress={skip} />
      </View>
      {importing && <Text accessibilityLiveRegion="polite" style={styles.importing}>{importing}</Text>}
    </ScrollView>
  </Screen>;
}

const styles = StyleSheet.create({
  container: { alignSelf: 'center', gap: spacing.md, maxWidth: 1100, padding: spacing.xl, width: '100%' },
  eyebrow: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  title: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '700', letterSpacing: -0.5 },
  subtitle: { color: colors.textMuted, fontSize: textScale.body, lineHeight: 25, maxWidth: 820 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.lg },
  importing: { color: colors.textMuted, fontSize: textScale.meta, marginTop: spacing.md },
});
