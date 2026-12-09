import Ionicons from '@expo/vector-icons/Ionicons';
import { useScreenSize } from '../theme/screen';
import * as DocumentPicker from 'expo-document-picker';
import { type Href, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Text } from '../components/NexusText';

import { FocusableCard } from '../components/FocusableCard';
import { ActionButton } from '../components/NexusUI';
import { PrimaryButton } from '../components/PrimaryButton';
import { Screen } from '../components/Screen';
import { importM3uFromFile, importM3uFromUrl } from '../services/m3uImportService';
import { describeSourceError } from '../services/sourceError';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { m3uUrlInputSchema, xtreamInputSchema } from '../types/validation';
import { importXtream, XtreamPartialImportError, type XtreamImportProgress } from '../services/xtreamImportService';
import { useI18n, localeOf } from '../i18n';
import { installDemoCatalog } from '../services/demoCatalog';
import { isCompleteProviderLink, readProviderLink } from '../services/providerLink';
import { CONNECTION_STEPS, connectionStep, describeImportActivity, importActivity } from '../services/importActivity';
import { experience } from '../storage/experience';
import { mediaAdvice } from '../services/mediaAdvice';
const textScale = Platform.isTV ? typography.tv : typography.mobile;

type Mode = 'chooser' | 'xtream';
type XtreamValues = { name: string; serverUrl: string; username: string; password: string };

// The pasted link covers a subscription and an M3U address; these are the other ways in.
const otherOptions = [
  { id: 'xtream', icon: 'create-outline' as const, title: ['Saisir serveur, identifiant et mot de passe', 'Enter server, username and password'], description: ['Si votre fournisseur vous a donné trois informations séparées.', 'If your provider gave you three separate details.'], tv: true },
  { id: 'm3u-file', icon: 'document-outline' as const, title: ['Fichier sur l’appareil', 'File on this device'], description: ['Un fichier .m3u ou .m3u8 enregistré sur l’appareil.', 'An .m3u or .m3u8 file saved on the device.'], tv: false },
  { id: 'demo', icon: 'sparkles-outline' as const, title: ['Essayer sans abonnement', 'Try without a subscription'], description: ['Un petit catalogue légal pour découvrir l’application.', 'A small legal catalog to explore the app.'], tv: true },
] as const;

/** A text field whose focus shows from across the room: on TV the remote moves through fields too. */
function Field({ style, onFocus, onBlur, ...props }: React.ComponentProps<typeof TextInput> & { ref?: React.Ref<TextInput> }) {
  const [focused, setFocused] = useState(false);
  return <TextInput {...props} onBlur={(event) => { setFocused(false); onBlur?.(event); }} onFocus={(event) => { setFocused(true); onFocus?.(event); }} style={[styles.input, style, focused && styles.inputFocused]} />;
}

/** Where the remote's typing can come from: the phone, rather than letter by letter on screen. */
function phoneTypingHint(tx: (fr: string, en: string) => string) {
  if (!Platform.isTV) return null;
  return Platform.OS === 'ios'
    ? tx('Astuce : sélectionnez le champ, votre iPhone propose alors de taper avec son clavier. Vous pouvez y coller le lien reçu par message.', 'Tip: select the field and your iPhone offers to type with its keyboard. You can paste the link you received there.')
    : tx('Astuce : sélectionnez le champ, puis tapez ou collez le lien depuis votre téléphone avec l’app Google TV (télécommande, bouton clavier).', 'Tip: select the field, then type or paste the link from your phone with the Google TV app (remote, keyboard button).');
}

export function AddPlaylistScreen() {
  const { language, tx } = useI18n();
  const validationMessage = (message?: string) => {
    if (!message) return tx('Vérifiez les informations saisies.', 'Check the information entered.');
    const messages: Record<string, string> = {
      'Adresse invalide': 'Invalid address',
      'Utilisez une adresse HTTP ou HTTPS': 'Use an HTTP or HTTPS address',
      'Le nom est obligatoire': 'Name is required',
      'Le nom est trop long': 'Name is too long',
      'L’identifiant est obligatoire': 'Username is required',
      'Le mot de passe est obligatoire': 'Password is required',
    };
    return tx(message, messages[message] ?? message);
  };
  const router = useRouter();
  const { compact, windowClass } = useScreenSize();
  const cardWidth = windowClass === 'expanded' ? '31%' : windowClass === 'medium' ? '46%' : '100%';
  const defaultName = tx('Mon abonnement', 'My subscription');
  const [mode, setMode] = useState<Mode>('chooser');
  const [pasted, setPasted] = useState('');
  const [name, setName] = useState(defaultName);
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [liveReady, setLiveReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canCancel, setCanCancel] = useState(false);
  // A subscription being connected: its steps replace the form, at the top of the screen.
  const [connecting, setConnecting] = useState<XtreamImportProgress | null>(null);
  // A first source leads on to « Mon univers » as soon as live TV is ready, while the rest imports.
  const [firstSource] = useState(() => !experience.get().completed);
  const downloadController = useRef<AbortController | null>(null);
  const submissionRef = useRef(false);
  const usernameRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);
  const scrollRef = useRef<ScrollView>(null);
  // The import goes on once the viewer has left this screen: it must not pull them back here.
  const left = useRef(false);
  useEffect(() => { left.current = false; return () => { left.current = true; }; }, []);
  const leaveFor = (href: '/welcome' | '/(tabs)/library' | '/(tabs)/live' | '/(tabs)' | `/ready?playlist=${string}`) => { if (!left.current) { left.current = true; router.replace(href as Href); } };
  // Samsung and LG load films and series with the channels; elsewhere the viewer chooses after them.
  const askMedia = mediaAdvice().ask;
  const finish = () => setTimeout(() => leaveFor(firstSource ? '/welcome' : '/(tabs)/library'), 700);

  async function runImport(
    initialStatus: string,
    action: () => Promise<{ channelCount: number; duplicateCount: number; ignoredCount: number }>,
  ) {
    if (submissionRef.current) return;
    submissionRef.current = true;
    setBusy(true);
    setError(null);
    setStatus(initialStatus);

    try {
      const report = await action();
      setStatus(tx(`${report.channelCount} chaînes importées, ${report.duplicateCount} doublons et ${report.ignoredCount} lignes ignorées.`, `${report.channelCount} channels imported, ${report.duplicateCount} duplicates and ${report.ignoredCount} lines ignored.`));
      finish();
    } catch (caughtError) {
      setStatus(null);
      setError(describeSourceError(caughtError));
    } finally {
      setBusy(false);
      submissionRef.current = false;
    }
  }

  async function importUrl(playlistName: string, address: string) {
    const parsed = m3uUrlInputSchema.safeParse({ name: playlistName, url: address });
    if (!parsed.success) {
      setError(validationMessage(parsed.error.issues[0]?.message));
      return;
    }

    const controller = new AbortController();
    downloadController.current = controller;
    setCanCancel(true);
    try {
      await runImport(tx('Téléchargement, analyse et enregistrement…', 'Downloading, analyzing and saving…'), () =>
        importM3uFromUrl(parsed.data.name, parsed.data.url, controller.signal),
      );
    } finally {
      downloadController.current = null;
      setCanCancel(false);
    }
  }

  async function pickLocalFile() {
    setError(null);
    const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
    if (result.canceled) return;

    const asset = result.assets[0];
    if (!asset) return;
    if (!/\.m3u8?$/i.test(asset.name)) {
      setError(tx('Sélectionnez un fichier portant l’extension .m3u ou .m3u8.', 'Select a file with the .m3u or .m3u8 extension.'));
      return;
    }

    const playlistName = asset.name.replace(/\.m3u8?$/i, '').trim() || tx('Playlist locale', 'Local playlist');
    await runImport(tx('Lecture, analyse et enregistrement…', 'Reading, analyzing and saving…'), () =>
      importM3uFromFile(playlistName, asset.uri, asset.size),
    );
  }

  async function connectXtream(values: XtreamValues) {
    const parsed = xtreamInputSchema.safeParse(values);
    if (!parsed.success) { setError(validationMessage(parsed.error.issues[0]?.message)); return; }
    if (submissionRef.current) return;
    submissionRef.current = true;
    setBusy(true); setError(null); setLiveReady(false);
    const host = (() => { try { return new URL(parsed.data.serverUrl).host; } catch { return parsed.data.serverUrl; } })();
    setStatus(tx(`Connexion à ${host} avec l’identifiant ${parsed.data.username}…`, `Connecting to ${host} as ${parsed.data.username}…`));
    // Live is committed first: the viewer can start watching while movies and series import.
    try {
      const report = await importXtream(parsed.data.name, parsed.data.serverUrl, { username: parsed.data.username, password: parsed.data.password }, (progress) => {
        importActivity.set(progress);
        setConnecting(progress);
        if (progress.stage === 'movies' || progress.stage === 'done') {
          setLiveReady(true);
          if (firstSource) leaveFor('/welcome');
        }
        const text = progress.stage === 'connecting' ? null : describeImportActivity(progress, language, tx);
        if (text) setStatus(text);
      });
      if (!askMedia) {
        setStatus(tx(`${report.channels} chaînes, ${report.movies} films et ${report.series} séries importés.`, `${report.channels} channels, ${report.movies} movies and ${report.series} series imported.`));
        finish();
      } else {
        // The channels are classified: « My world » first for a first source, then the question on films and series.
        setStatus(tx(`${report.channels} chaînes prêtes.`, `${report.channels} channels ready.`));
        setTimeout(() => leaveFor(firstSource ? '/welcome' : `/ready?playlist=${report.playlistId}`), 700);
      }
    } catch (caught) {
      if (caught instanceof XtreamPartialImportError) {
        setStatus(tx(`${caught.counts.channels} chaînes Live disponibles.`, `${caught.counts.channels} Live channels available.`));
        setError(`${caught.message} ${describeSourceError(caught.cause)}`);
      } else { setStatus(null); setLiveReady(false); setError(describeSourceError(caught)); }
    }
    finally { importActivity.end(); setConnecting(null); setBusy(false); submissionRef.current = false; }
  }

  /** The pasted link or message: connects at once when it says everything, otherwise asks what is missing. */
  function submitPasted() {
    if (!pasted.trim()) { setError(tx('Collez d’abord dans le champ le lien ou le message reçu de votre fournisseur.', 'First paste the link or message from your provider into the field.')); return; }
    const link = readProviderLink(pasted);
    if (!link) {
      setError(tx('Aucune adresse trouvée dans ce texte. Collez le lien complet reçu de votre fournisseur, ou saisissez le serveur, l’identifiant et le mot de passe.', 'No address found in this text. Paste the full link from your provider, or enter the server, username and password.'));
      return;
    }
    if (link.kind === 'm3u') { void importUrl(defaultName, link.url); return; }
    setServerUrl(link.serverUrl); setUsername(link.username); setPassword(link.password); setName(defaultName);
    if (isCompleteProviderLink(link)) { void connectXtream({ name: defaultName, ...link }); return; }
    setMode('xtream');
    setError(tx('Serveur trouvé. Il manque l’identifiant ou le mot de passe : complétez ci-dessous.', 'Server found. The username or password is missing: fill it in below.'));
    setTimeout(() => (link.username ? passwordRef : usernameRef).current?.focus(), 100);
  }

  async function installDemo() {
    if (submissionRef.current) return;
    submissionRef.current = true;
    setBusy(true);
    setError(null);
    setStatus(tx('Installation du catalogue de démonstration légal…', 'Installing the legal demo catalog…'));
    try {
      const report = await installDemoCatalog();
      setStatus(report.installed
        ? tx('Mode démonstration installé : Live, films et série prêts à tester.', 'Demo mode installed: Live, movies, and series are ready to test.')
        : tx('Le mode démonstration est déjà installé.', 'Demo mode is already installed.'));
      setTimeout(() => leaveFor('/(tabs)'), 700);
    } catch (caught) {
      setStatus(null);
      setError(caught instanceof Error ? caught.message : tx('Installation du mode démonstration impossible.', 'Unable to install demo mode.'));
    } finally {
      setBusy(false);
      submissionRef.current = false;
    }
  }

  function chooseOption(id: (typeof otherOptions)[number]['id']) {
    setError(null);
    if (id === 'demo') void installDemo();
    if (id === 'xtream') setMode('xtream');
    if (id === 'm3u-file') void pickLocalFile();
  }

  // The import progress sits below the form. On TV the disabled buttons cannot
  // take focus to scroll there, so bring it into view as soon as it changes.
  useEffect(() => {
    if (connecting) scrollRef.current?.scrollTo({ y: 0, animated: true });
    else if (busy || status || error) scrollRef.current?.scrollToEnd({ animated: true });
  }, [busy, status, error, connecting]);

  const hint = phoneTypingHint(tx);
  return (
    <Screen>
      <ScrollView ref={scrollRef} contentContainerStyle={[styles.container, compact && styles.containerCompact]} keyboardShouldPersistTaps="handled">
        <Text style={styles.eyebrow}>{tx('Nouvelle source', 'New source')}</Text>
        <Text style={[styles.title, compact && styles.titleCompact]}>{connecting ? tx('Connexion de votre abonnement', 'Connecting your subscription') : mode === 'chooser' ? tx('Ajoutez votre abonnement', 'Add your subscription') : tx('Serveur, identifiant et mot de passe', 'Server, username and password')}</Text>
        <Text style={styles.subtitle}>{connecting ? (askMedia ? tx('Les chaînes d’abord, classées pour être trouvées tout de suite. Vous choisirez ensuite pour les films et séries.', 'Channels first, sorted so you can find them at once. You will then choose for movies and series.') : tx('Les chaînes d’abord : vous pourrez regarder dès qu’elles sont prêtes. Les films et séries suivent en arrière-plan.', 'Channels first: you can watch as soon as they are ready. Movies and series follow in the background.')) : mode === 'chooser'
          ? tx('Collez le lien ou le message reçu de votre fournisseur : l’application y trouve le serveur, l’identifiant et le mot de passe.', 'Paste the link or message from your provider: the app finds the server, username and password in it.')
          : tx('Recopiez les trois informations données par votre fournisseur.', 'Copy the three details your provider gave you.')}</Text>

        {connecting ? <ConnectionSteps progress={connecting} /> : mode === 'chooser' ? (
          <>
            <View style={styles.form}>
              <Field accessibilityLabel={tx('Lien ou message de votre fournisseur', 'Link or message from your provider')} autoCapitalize="none" autoCorrect={false} editable={!busy} keyboardType={Platform.isTV ? 'url' : 'default'} multiline={!Platform.isTV}
                onChangeText={(value) => { setPasted(value); setError(null); }} onSubmitEditing={submitPasted} placeholder="http://… username=… password=…" returnKeyType="go" style={!Platform.isTV && styles.pasteArea} value={pasted} />
              {hint && <Text style={styles.hint}>{hint}</Text>}
              <View style={[styles.actions, compact && styles.actionsCompact]}>
                <ActionButton disabled={busy} icon="arrow-forward" label={tx('Continuer', 'Continue')} onPress={submitPasted} style={compact && styles.buttonCompact} />
              </View>
            </View>
            <Text style={styles.section}>{tx('Autres façons d’ajouter', 'Other ways to add')}</Text>
            <View style={styles.grid}>
              {otherOptions.filter((option) => option.tv || !Platform.isTV).map((option) => (
                <FocusableCard accessibilityRole="button" disabled={busy} key={option.id} onPress={() => chooseOption(option.id)} style={[styles.card, { width: cardWidth }]}>
                  <Ionicons color={colors.accentStrong} name={option.icon} size={28} />
                  <Text style={styles.cardTitle}>{tx(option.title[0], option.title[1])}</Text>
                  <Text style={styles.cardDescription}>{tx(option.description[0], option.description[1])}</Text>
                </FocusableCard>
              ))}
            </View>
          </>
        ) : (
          <View style={styles.form}>
            <Text style={styles.label}>{tx('Adresse du serveur', 'Server address')}</Text>
            <Field autoCapitalize="none" autoCorrect={false} editable={!busy} keyboardType="url" onChangeText={setServerUrl} onSubmitEditing={() => usernameRef.current?.focus()} placeholder={tx('http://serveur.exemple:8080', 'http://server.example:8080')} returnKeyType="next" value={serverUrl} />
            <Text style={styles.label}>{tx('Identifiant', 'Username')}</Text>
            <Field autoCapitalize="none" autoCorrect={false} editable={!busy} onChangeText={setUsername} onSubmitEditing={() => passwordRef.current?.focus()} placeholder={tx('Identifiant', 'Username')} ref={usernameRef} returnKeyType="next" value={username} />
            <Text style={styles.label}>{tx('Mot de passe', 'Password')}</Text>
            <Field autoCapitalize="none" autoCorrect={false} editable={!busy} onChangeText={setPassword} onSubmitEditing={() => void connectXtream({ name, serverUrl, username, password })} placeholder={tx('Mot de passe', 'Password')} ref={passwordRef} returnKeyType="go" secureTextEntry value={password} />
            <Text style={styles.label}>{tx('Nom affiché', 'Display name')}</Text>
            <Field editable={!busy} maxLength={80} onChangeText={setName} placeholder={defaultName} value={name} />
            {hint && <Text style={styles.hint}>{hint}</Text>}
            <View style={[styles.actions, compact && styles.actionsCompact]}>
              <ActionButton disabled={busy} label={tx('Connecter', 'Connect')} onPress={() => void connectXtream({ name, serverUrl, username, password })} style={compact && styles.buttonCompact} />
              <ActionButton disabled={busy} label={tx('Retour', 'Back')} onPress={() => { setMode('chooser'); setError(null); }} style={compact && styles.buttonCompact} variant="secondary" />
            </View>
          </View>
        )}

        {(busy || status) && (
          <View style={styles.feedback}>
            {busy && !connecting && <ActivityIndicator color={colors.accentStrong} />}
            {!connecting && <Text style={styles.status}>{status}</Text>}
            {busy && canCancel && (
              <PrimaryButton label={tx('Annuler', 'Cancel')} onPress={() => downloadController.current?.abort()} />
            )}
            {liveReady && (
              <PrimaryButton autoFocus label={tx('Regarder le Live', 'Watch Live')} onPress={() => leaveFor('/(tabs)/live')} />
            )}
          </View>
        )}
        {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      </ScrollView>
    </Screen>
  );
}

/** The steps of a first connection, numbered, the current one turning; how many channels came once known. */
export function ConnectionSteps({ progress }: { progress: XtreamImportProgress }) {
  const { tx, language } = useI18n();
  const step = connectionStep(progress.stage);
  const channels = progress.channels.toLocaleString(localeOf(language));
  const labels = [
    tx('Connexion au fournisseur', 'Connecting to the provider'),
    tx('Téléchargement de la liste des chaînes', 'Downloading the channel list'),
    progress.channels ? tx(`Enregistrement de ${channels} chaînes`, `Saving ${channels} channels`) : tx('Enregistrement des chaînes', 'Saving the channels'),
    tx('Classement pour la recherche', 'Sorting for search'),
  ];
  // Where the import stands, the current step counting for half: it never looks stuck at zero.
  const done = Math.min((step + 0.5) / CONNECTION_STEPS.length, 1);
  const shown = Math.min(step + 1, CONNECTION_STEPS.length);
  return <View accessibilityLiveRegion="polite" style={styles.steps}>
    <Text style={styles.stepCount}>{tx(`Étape ${shown} sur ${CONNECTION_STEPS.length}`, `Step ${shown} of ${CONNECTION_STEPS.length}`)}</Text>
    <View accessible accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(done * 100) }} style={styles.track}><View style={[styles.bar, { width: `${done * 100}%` }]} /></View>
    {progress.channels > 0 && <Text style={styles.received}>{tx(`${channels} chaînes reçues`, `${channels} channels received`)}</Text>}
    {labels.map((label, index) => <View key={label} style={styles.step}>
      <View style={styles.stepIcon}>{index < step ? <Ionicons color={colors.success} name="checkmark-circle" size={26} />
        : index === step ? <ActivityIndicator color={colors.accentStrong} /> : <Ionicons color={colors.textMuted} name="ellipse-outline" size={26} />}</View>
      <Text style={[styles.stepLabel, index > step && styles.stepPending]}>{`${index + 1}. ${label}${index === step ? '…' : ''}`}</Text>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  steps: { gap: spacing.md, marginTop: spacing.xl, maxWidth: 760 },
  track: { backgroundColor: colors.surfaceHigh, borderRadius: radii.pill, height: 6, overflow: 'hidden' },
  bar: { backgroundColor: colors.accent, borderRadius: radii.pill, height: 6 },
  received: { color: colors.textMuted, fontSize: textScale.meta },
  stepCount: { color: colors.accentStrong, fontSize: textScale.body, fontWeight: '700' },
  step: { alignItems: 'center', flexDirection: 'row', gap: spacing.md },
  stepIcon: { alignItems: 'center', height: 28, justifyContent: 'center', width: 28 },
  stepLabel: { color: colors.text, flex: 1, fontSize: textScale.body },
  stepPending: { color: colors.textMuted },
  container: { padding: spacing.xl },
  containerCompact: { padding: 20, paddingBottom: 80 },
  eyebrow: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  title: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '700', letterSpacing: -1, marginTop: spacing.sm, maxWidth: 780 },
  titleCompact: { fontSize: textScale.pageTitle, lineHeight: 30 },
  subtitle: { color: colors.textMuted, fontSize: textScale.body, lineHeight: 25, marginTop: spacing.md, maxWidth: 760 },
  section: { color: colors.text, fontSize: textScale.label, fontWeight: '700', marginTop: spacing.xl },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.md },
  card: { minHeight: 150 },
  cardTitle: { color: colors.text, fontSize: textScale.label, fontWeight: '700', marginTop: spacing.md },
  cardDescription: { color: colors.textMuted, fontSize: textScale.meta, lineHeight: 20, marginTop: spacing.xs },
  form: { gap: spacing.sm, marginTop: spacing.xl, maxWidth: 760 },
  label: { color: colors.text, fontSize: textScale.label, fontWeight: '700', marginTop: spacing.md },
  input: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, color: colors.text, fontSize: textScale.body, minHeight: 56, paddingHorizontal: spacing.md },
  inputFocused: { borderColor: colors.focus, borderWidth: 2 },
  pasteArea: { minHeight: 104, paddingVertical: spacing.sm, textAlignVertical: 'top' },
  hint: { color: colors.textMuted, fontSize: textScale.meta, lineHeight: 20 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.md },
  actionsCompact: { flexDirection: 'column' },
  buttonCompact: { alignSelf: 'stretch', width: '100%' },
  feedback: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, marginTop: spacing.xl },
  status: { color: colors.success, flex: 1, fontSize: textScale.body },
  error: { color: colors.danger, fontSize: textScale.body, lineHeight: 23, marginTop: spacing.lg, maxWidth: 760 },
});
