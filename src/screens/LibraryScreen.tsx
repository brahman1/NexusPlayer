import { useFocusEffect, useRouter } from 'expo-router';
import { useScreenSize } from '../theme/screen';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Modal, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Text } from '../components/NexusText';

import { FocusableCard } from '../components/FocusableCard';
import { ImportTimingsPanel } from '../components/ImportTimingsPanel';
import { PrimaryButton } from '../components/PrimaryButton';
import { ActionButton as DialogButton, EmptyState, StatusBanner, useConfirm } from '../components/NexusUI';
import { AppBar } from '../components/ui';
import { useRailLayout } from '../hooks/useRailLayout';
import { Screen } from '../components/Screen';
import { SQLitePlaylistRepository } from '../repositories/SQLitePlaylistRepository';
import { refreshM3uPlaylist } from '../services/m3uImportService';
import { colors, overlays, radii, spacing, typography } from '../theme/tokens';
import type { Playlist } from '../types/domain';
import { endpointForDisplay } from '../utils/endpoint';
import { refreshXtreamPlaylist, removeXtreamCredentials } from '../services/xtreamImportService';
import { sumXtreamSyncReport } from '../services/xtreamSync';
import { refreshStepText } from '../services/importActivity';
import { useI18n } from '../i18n';
import { describeSourceError } from '../services/sourceError';
import { describeSubscription } from '../services/subscriptionStatus';
import { subscriptions } from '../storage/subscriptions';
import { useSubscriptionsVersion } from '../hooks/useSubscriptions';
import { mediaPlan, useMediaPlans, type MediaChoice } from '../storage/mediaPlan';
import { chooseXtreamMedia, isLoadingXtreamMedia } from '../services/xtreamMedia';

/** Where the films and series of an Xtream source stand, in one line of its card. */
export function mediaStateText(choice: MediaChoice, loading: boolean, tx: (fr: string, en: string) => string) {
  if (loading) return tx('Films et séries : chargement en cours', 'Movies and series: loading');
  switch (choice) {
    case 'loaded': return tx('Films et séries : chargés', 'Movies and series: loaded');
    case 'tonight': return tx('Films et séries : prévus cette nuit', 'Movies and series: planned tonight');
    case 'off': return tx('Films et séries : désactivés', 'Movies and series: turned off');
    case 'now': return tx('Films et séries : à reprendre', 'Movies and series: to resume');
    default: return tx('Films et séries : pas encore chargés', 'Movies and series: not loaded yet');
  }
}
const textScale = Platform.isTV ? typography.tv : typography.mobile;

const repository = new SQLitePlaylistRepository();

function ActionButton({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <FocusableCard accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.action, disabled && styles.disabled]}>
      <Text style={styles.actionLabel}>{label}</Text>
    </FocusableCard>
  );
}

export function LibraryScreen() {
  const { language, tx } = useI18n();
  useSubscriptionsVersion();
  const router = useRouter();
  const { compact } = useScreenSize();
  const rail = useRailLayout();
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<Playlist | null>(null);
  const [managing, setManaging] = useState<Playlist | null>(null);
  // The films and series line of each card follows the viewer's choice.
  useMediaPlans();
  const [renameValue, setRenameValue] = useState('');
  const { confirm, dialog } = useConfirm();

  const load = useCallback(async () => {
    try {
      setError(null);
      setPlaylists(await repository.list());
    } catch (caughtError) {
      setError(describeSourceError(caughtError));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  function requestDelete(playlist: Playlist) {
    confirm({
      title: tx('Supprimer la playlist ?', 'Delete playlist?'),
      message: tx(`« ${playlist.name} » et ses ${playlist.channelCount} chaînes seront supprimées de cet appareil.`, `"${playlist.name}" and its ${playlist.channelCount} channels will be deleted from this device.`),
      confirmLabel: tx('Supprimer', 'Delete'),
      destructive: true,
      onConfirm: () => {
            setBusyId(playlist.id);
            // Gone from the list at once; removing it can wait behind an import's writes.
            setPlaylists((current) => current.filter((item) => item.id !== playlist.id));
            repository.remove(playlist.id)
              .then(() => { mediaPlan.remove(playlist.id); return playlist.sourceKind === 'xtream' ? removeXtreamCredentials(playlist.id) : undefined; })
              .then(() => {
                setNotice(tx(`« ${playlist.name} » a été supprimée.`, `"${playlist.name}" was deleted.`));
                return load();
              })
              .catch((caught) => {
                setError(describeSourceError(caught));
                return load();
              })
              .finally(() => setBusyId(null));
      },
    });
  }

  async function refresh(playlist: Playlist) {
    setBusyId(playlist.id);
    setError(null);
    setNotice(tx(`Actualisation de « ${playlist.name} »…`, `Refreshing "${playlist.name}"…`));
    try {
      if (playlist.sourceKind === 'xtream') {
        // A refresh of a large source takes minutes: the banner says which step it is at.
        const report = sumXtreamSyncReport(await refreshXtreamPlaylist(playlist, (step) => setNotice(refreshStepText(playlist.name, step, tx))));
        setNotice(tx(`Xtream synchronisé : +${report.added}, ${report.modified} modifiés, ${report.removed} supprimés, ${report.unchanged} inchangés.`, `Xtream synced: +${report.added}, ${report.modified} modified, ${report.removed} removed, ${report.unchanged} unchanged.`));
        await load();
        return;
      }
      const report = await refreshM3uPlaylist(playlist);
      setNotice(report.notModified
        ? tx(`« ${playlist.name} » est déjà à jour (${report.total} chaînes).`, `"${playlist.name}" is already up to date (${report.total} channels).`)
        : tx(`${report.total} chaînes : +${report.added}, ${report.modified} modifiées, ${report.removed} supprimées, ${report.unchanged} inchangées.`, `${report.total} channels: +${report.added}, ${report.modified} modified, ${report.removed} removed, ${report.unchanged} unchanged.`));
      await load();
    } catch (caught) {
      setNotice(tx('La dernière version valide a été conservée.', 'The latest valid version was kept.'));
      await load();
      setError(describeSourceError(caught));
    } finally {
      setBusyId(null);
    }
  }

  function openRename(playlist: Playlist) {
    setManaging(null);
    setRenameValue(playlist.name);
    setRenaming(playlist);
  }

  async function submitRename() {
    if (!renaming) return;
    const nextName = renameValue.trim();
    if (!nextName) {
      setError(tx('Le nom de la playlist est obligatoire.', 'The playlist name is required.'));
      return;
    }
    setBusyId(renaming.id);
    try {
      await repository.rename(renaming.id, nextName);
      setRenaming(null);
      setNotice(tx('Playlist renommée.', 'Playlist renamed.'));
      await load();
    } catch (caught) {
      setError(describeSourceError(caught));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Screen navigation>
      <AppBar actions={[{ icon: 'add', label: tx('Ajouter une source', 'Add a source'), onPress: () => router.push('/add-playlist'), testID: 'library-add' }]} onBack={rail ? undefined : () => { if (router.canGoBack()) router.back(); else router.navigate('/(tabs)/more'); }} title={tx('Vos sources', 'Your sources')} />
      <View style={[styles.container, compact && styles.containerCompact]}>

        {notice && <StatusBanner kind="success" title={notice} />}
        {error && <StatusBanner kind="error" title={error} />}

        {loading ? <ActivityIndicator color={colors.accentStrong} size="large" /> : playlists.length === 0 ? (
          <EmptyState icon="server-outline" title={tx('Aucune source importée', 'No source imported')} detail={tx('Collez le lien reçu de votre fournisseur, ou saisissez serveur, identifiant et mot de passe.', 'Paste the link from your provider, or enter server, username and password.')} action={<PrimaryButton label={tx('Ajouter une source', 'Add a source')} onPress={() => router.push('/add-playlist')} />} />
        ) : (
          // Not a FlatList: on TV, react-native-tvos wraps vertical lists in an unstyled focus guide sized to
          // its content, so the list overflows the screen and never scrolls (last source out of reach).
          <ScrollView contentContainerStyle={styles.list} style={styles.listView}>
            {playlists.map((item, index) => {
              const busy = busyId === item.id;
              const account = item.sourceKind === 'xtream' ? subscriptions.get(item.id) : null;
              const plan = account ? describeSubscription(account, language) : null;
              return (
                <View key={item.id} style={styles.playlistGroup}>
                  <FocusableCard
                    autoFocus={index === 0}
                    disabled={busy}
                    onPress={() => router.push({ pathname: '/playlist/[id]', params: { id: item.id } })}
                    still
                    style={styles.playlistCard}
                  >
                    <Text style={styles.playlistName}>{item.name}</Text>
                    <Text style={styles.meta}>
                      {tx(`${item.channelCount} chaînes`, `${item.channelCount} channels`)} · {item.sourceKind === 'demo' ? tx('Démo légale', 'Legal demo') : item.sourceKind === 'm3u-file' ? tx('Fichier local', 'Local file') : item.sourceKind === 'xtream' ? 'Xtream Codes' : tx('Lien M3U', 'M3U link')}
                    </Text>
                    <Text numberOfLines={1} style={styles.endpoint}>{endpointForDisplay(item.endpoint)}</Text>
                    {item.sourceKind === 'xtream' && <Text style={styles.meta}>{mediaStateText(mediaPlan.choice(item.id), isLoadingXtreamMedia(item.id), tx)}</Text>}
                    {plan && <Text style={[styles.plan, plan.tone === 'warning' && styles.planWarning, plan.tone === 'danger' && styles.planDanger]}>{plan.text}</Text>}
                    {item.lastError && <Text style={styles.cardError}>{item.lastError}</Text>}
                  </FocusableCard>
                  <View style={styles.actions}><ActionButton disabled={busy} label={busy ? tx('Traitement…', 'Processing…') : tx('Gérer', 'Manage')} onPress={() => setManaging(item)} /></View>
                </View>
              );
            })}
            {/* The last import's step durations: folded, after the sources (a diagnostic). */}
            <ImportTimingsPanel />
          </ScrollView>
        )}
      </View>

      <Modal animationType="fade" onRequestClose={() => setManaging(null)} transparent visible={Boolean(managing)}>
        <View style={styles.modalBackdrop}><View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{managing?.name}</Text>
          <Text style={styles.endpoint}>{endpointForDisplay(managing?.endpoint ?? null)}</Text>
          <View style={styles.actions}>
            {managing?.sourceKind === 'xtream' && mediaPlan.choice(managing.id) !== 'loaded' && !isLoadingXtreamMedia(managing.id) && <>
              <DialogButton label={tx('Charger les films et séries', 'Load movies and series')} onPress={() => { const item = managing; setManaging(null); chooseXtreamMedia(item.id, 'now'); }} />
              {mediaPlan.choice(managing.id) === 'tonight'
                ? <DialogButton label={tx('Annuler le chargement de cette nuit', 'Cancel tonight’s load')} variant="secondary" onPress={() => { chooseXtreamMedia(managing.id, 'off'); setManaging(null); }} />
                : <DialogButton label={tx('Les charger cette nuit', 'Load them tonight')} variant="secondary" onPress={() => { chooseXtreamMedia(managing.id, 'tonight'); setManaging(null); }} />}
            </>}
            <DialogButton label={tx('Renommer', 'Rename')} variant="secondary" onPress={() => managing && openRename(managing)} />
            <DialogButton disabled={managing?.sourceKind !== 'm3u-url' && managing?.sourceKind !== 'xtream'} label={tx('Actualiser', 'Refresh')} variant="secondary" onPress={() => { const item = managing; setManaging(null); if (item) void refresh(item); }} />
            <DialogButton label={tx('Diagnostiquer', 'Diagnose')} variant="secondary" onPress={() => { if (managing) setNotice(tx(`${managing.sourceKind.toUpperCase()} · ${managing.channelCount} chaînes · dernière synchronisation ${managing.lastSyncedAt ? new Date(managing.lastSyncedAt).toLocaleString(language === 'fr' ? 'fr-FR' : 'en-US') : 'inconnue'}. Adresse et identifiants masqués.`, `${managing.sourceKind.toUpperCase()} · ${managing.channelCount} channels · last sync ${managing.lastSyncedAt ? new Date(managing.lastSyncedAt).toLocaleString('en-US') : 'unknown'}. Address and credentials hidden.`)); setManaging(null); }} />
            <DialogButton label={tx('Supprimer', 'Delete')} variant="danger" onPress={() => { const item = managing; setManaging(null); if (item) requestDelete(item); }} />
            <DialogButton label={tx('Fermer', 'Close')} onPress={() => setManaging(null)} variant="secondary" />
          </View>
        </View></View>
      </Modal>

      <Modal animationType="fade" onRequestClose={() => setRenaming(null)} transparent visible={Boolean(renaming)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{tx('Renommer la playlist', 'Rename playlist')}</Text>
            <TextInput
              autoFocus
              maxLength={80}
              onChangeText={setRenameValue}
              onSubmitEditing={() => void submitRename()}
              selectTextOnFocus
              style={styles.input}
              value={renameValue}
            />
            <View style={styles.actions}>
              <PrimaryButton label={tx('Enregistrer', 'Save')} onPress={() => void submitRename()} />
              <DialogButton label={tx('Annuler', 'Cancel')} onPress={() => setRenaming(null)} variant="secondary" />
            </View>
          </View>
        </View>
      </Modal>
      {dialog}
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.xl, paddingTop: spacing.sm },
  containerCompact: { padding: 20, paddingTop: spacing.sm },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  title: { color: colors.text, fontSize: textScale.pageTitle, fontWeight: '700' },
  subtitle: { color: colors.textMuted, fontSize: textScale.body, marginTop: spacing.xs },
  notice: { color: colors.success, fontSize: textScale.label, marginTop: spacing.md },
  list: { gap: spacing.md, paddingVertical: spacing.lg },
  listView: { flex: 1 },
  // The card and its "Manage" button side by side on wide screens, stacked on phones.
  playlistGroup: { alignItems: Platform.isTV ? 'center' : 'stretch', flexDirection: Platform.isTV ? 'row' : 'column', gap: spacing.md, maxWidth: 1040 },
  playlistCard: { flex: Platform.isTV ? 1 : undefined, minHeight: 120, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  playlistName: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  meta: { color: colors.accentStrong, fontSize: textScale.label, marginTop: spacing.sm },
  endpoint: { color: colors.textMuted, fontSize: textScale.meta, marginTop: spacing.sm },
  plan: { color: colors.text, fontSize: textScale.meta, fontWeight: '600', marginTop: spacing.sm },
  planWarning: { color: colors.warning },
  planDanger: { color: colors.danger },
  cardError: { color: colors.warning, fontSize: textScale.meta, marginTop: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  action: { minHeight: 48, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  actionLabel: { color: colors.text, fontSize: textScale.label, fontWeight: '700' },
  disabled: { opacity: 0.4 },
  empty: { flex: 1, justifyContent: 'center' },
  emptyTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  emptyText: { color: colors.textMuted, fontSize: textScale.body, marginTop: spacing.sm },
  error: { color: colors.danger, fontSize: textScale.label, marginTop: spacing.md },
  modalBackdrop: { alignItems: 'center', backgroundColor: overlays.video, flex: 1, justifyContent: 'center', padding: 20 },
  modalCard: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderRadius: radii.lg, borderWidth: 1, gap: spacing.md, maxWidth: 680, padding: spacing.xl, width: '100%' },
  modalTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  input: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radii.md, borderWidth: 1, color: colors.text, fontSize: textScale.body, minHeight: 56, paddingHorizontal: spacing.md },
});
