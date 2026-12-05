import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/NexusText';

import { ActionButton, LoadingSkeleton, PageHeader, Panel, StatusBanner } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { useI18n } from '../i18n';
import { configuredSubscriptionClient } from '../services/subscriptionClient';
import { entitlementPlan } from '../services/subscriptionPlans';
import { safeErrorMessage } from '../services/safeError';
import { clearAccountSession, getOrCreateDeviceIdentity, loadAccountSession } from '../storage/accountVault';
import { colors, radii, spacing, typography } from '../theme/tokens';
import type { RegisteredDevice, SubscriptionEntitlement, SubscriptionPlanId } from '../types/account';
const textScale = Platform.isTV ? typography.tv : typography.mobile;

export function AccountScreen() {
  const { tx } = useI18n();
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [deviceSuffix, setDeviceSuffix] = useState('');
  const [entitlement, setEntitlement] = useState<SubscriptionEntitlement | null>(null);
  const [devices, setDevices] = useState<RegisteredDevice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<{ generation: number; controller?: AbortController }>({ generation: 0 });
  const mutation = useRef(false);
  const [busy, setBusy] = useState(false);
  const plan = useMemo(() => entitlementPlan(entitlement), [entitlement]);

  const load = useCallback(async () => {
    request.current.controller?.abort();
    const controller = new AbortController();
    const generation = ++request.current.generation;
    request.current.controller = controller;
    const current = () => request.current.generation === generation;
    setLoading(true);
    setError(null);
    const client = configuredSubscriptionClient();
    setConfigured(Boolean(client));
    try {
      const [session, identity] = await Promise.all([loadAccountSession(), getOrCreateDeviceIdentity()]);
      if (!current()) return;
      setSignedIn(Boolean(session && client));
      setDeviceSuffix(identity.installationId.slice(-6).toUpperCase());
      setEntitlement(null);
      setDevices([]);
      if (!session || !client) return;
      const registered = await client.registerCurrentDevice(tx('Cet appareil', 'This device'), controller.signal);
      const [nextEntitlement, nextDevices] = await Promise.all([client.entitlement(controller.signal), client.devices(controller.signal)]);
      if (!current()) return;
      setEntitlement(nextEntitlement);
      setDevices(nextDevices.some((item) => item.id === registered.id) ? nextDevices : [registered, ...nextDevices]);
    } catch (caught) {
      if (current()) { setEntitlement(null); setDevices([]); setError(safeErrorMessage(caught)); }
    } finally {
      if (current()) setLoading(false);
    }
  }, [tx]);

  useFocusEffect(useCallback(() => {
    void load();
    return () => { request.current.generation++; request.current.controller?.abort(); };
  }, [load]));

  const mutate = async (operation: (signal?: AbortSignal) => Promise<unknown>) => {
    if (mutation.current) return;
    mutation.current = true;
    setBusy(true);
    const generation = request.current.generation;
    try {
      await operation(request.current.controller?.signal);
      if (generation === request.current.generation) await load();
    } catch (caught) {
      if (generation === request.current.generation) setError(safeErrorMessage(caught));
    } finally { mutation.current = false; setBusy(false); }
  };

  const disconnect = () => Alert.alert(
    tx('Se déconnecter ?', 'Sign out?'),
    tx('Les données locales resteront sur cet appareil. La synchronisation sera interrompue.', 'Local data will remain on this device. Sync will stop.'),
    [
      { style: 'cancel', text: tx('Annuler', 'Cancel') },
      { style: 'destructive', text: tx('Se déconnecter', 'Sign out'), onPress: () => { void mutate(() => clearAccountSession()); } },
    ],
  );

  const removeDevice = (device: RegisteredDevice) => Alert.alert(
    tx('Retirer cet appareil ?', 'Remove this device?'),
    device.label,
    [
      { style: 'cancel', text: tx('Annuler', 'Cancel') },
      { style: 'destructive', text: tx('Retirer', 'Remove'), onPress: () => {
        const client = configuredSubscriptionClient();
        if (!client) return;
        void mutate((signal) => client.removeDevice(device.id, signal));
      } },
    ],
  );

  const planName = (id: SubscriptionPlanId) => id === 'free' ? tx('Gratuit', 'Free') : id === 'premium' ? 'Premium' : id === 'family' ? 'Family' : tx('Local à vie', 'Local lifetime');

  return <Screen navigation><ScrollView contentContainerStyle={styles.container}>
    <PageHeader eyebrow={tx('COMPTE NEXUS', 'NEXUS ACCOUNT')} title={tx('Compte et abonnement', 'Account & subscription')} subtitle={tx('Vos droits et vos appareils, sans adresse MAC.', 'Your access and devices, without a MAC address.')} />
    {loading ? <LoadingSkeleton rows={4} /> : <>
      {!configured && <StatusBanner kind="warning" title={tx('Service de compte non configuré', 'Account service not configured')} detail={tx('Le mode gratuit local reste actif. Les connexions et achats seront activés après configuration sécurisée du serveur.', 'Local free mode remains active. Sign-in and purchases will be enabled after secure server configuration.')} />}
      {error && <StatusBanner kind="error" title={tx('Synchronisation impossible', 'Unable to sync')} detail={error} />}
      {error && <ActionButton icon="refresh" label={tx('Réessayer', 'Retry')} onPress={() => void load()} />}
      <Panel style={styles.currentPlan}>
        <View style={styles.planIcon}><Ionicons color={colors.accent} name="diamond-outline" size={28} /></View>
        <View style={styles.planCopy}><Text style={styles.kicker}>{tx('FORFAIT ACTUEL', 'CURRENT PLAN')}</Text><Text style={styles.currentPlanName}>{planName(plan.id)}</Text><Text style={styles.detail}>{tx(`${plan.maxDevices} appareil(s) · ${plan.maxConcurrentStreams} lecture(s) simultanée(s)`, `${plan.maxDevices} device(s) · ${plan.maxConcurrentStreams} concurrent playback session(s)`)}</Text></View>
        <Text style={styles.badge}>{!configured ? tx('MODE LOCAL', 'LOCAL MODE') : plan.ads ? tx('GRATUIT', 'FREE') : tx('SANS PUB', 'AD-FREE')}</Text>
      </Panel>

      {configured && <StatusBanner kind="warning" title={tx('Achats indisponibles', 'Purchases unavailable')} detail={tx('Aucun achat n’est proposé tant que les offres des boutiques et leur validation serveur ne sont pas activées.', 'No purchases are offered until store offerings and server validation are enabled.')} />}

      <View style={styles.section}><View style={styles.sectionHeading}><Text style={styles.sectionTitle}>{tx('Mes appareils', 'My devices')}</Text><Text style={styles.counter}>{signedIn ? `${devices.length}/${plan.maxDevices}` : `1/${plan.maxDevices}`}</Text></View>
        {!signedIn ? <Panel><Text style={styles.deviceName}>{Platform.isTV ? tx('Téléviseur actuel', 'Current TV') : tx('Appareil actuel', 'Current device')}</Text><Text style={styles.detail}>{tx(`Installation •••${deviceSuffix}`, `Installation •••${deviceSuffix}`)}</Text></Panel> : devices.map((device) => <Panel key={device.id} style={styles.device}><View style={styles.deviceCopy}><Text style={styles.deviceName}>{device.label}</Text><Text style={styles.detail}>{device.platform} · {new Date(device.lastSeenAt).toLocaleDateString()}</Text></View><ActionButton icon="trash-outline" label={tx('Retirer', 'Remove')} variant="danger" onPress={() => removeDevice(device)} /></Panel>)}
      </View>
      {signedIn && <ActionButton disabled={busy} icon="log-out-outline" label={tx('Se déconnecter', 'Sign out')} variant="secondary" onPress={disconnect} />}
    </>}
  </ScrollView></Screen>;
}

const styles = StyleSheet.create({
  container: { gap: spacing.xl, padding: spacing.xl, paddingBottom: 112 },
  currentPlan: { alignItems: 'center', borderColor: colors.accentDeep, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  planIcon: { alignItems: 'center', backgroundColor: colors.accentSurface, borderRadius: radii.md, height: 56, justifyContent: 'center', width: 56 },
  planCopy: { flex: 1, minWidth: 0 }, kicker: { color: colors.accent, fontSize: textScale.meta, fontWeight: '700', letterSpacing: 1.5 },
  currentPlanName: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700', marginTop: spacing.xs }, badge: { color: colors.text, backgroundColor: colors.accentSurface, borderRadius: radii.pill, fontSize: textScale.meta, fontWeight: '700', overflow: 'hidden', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  section: { gap: spacing.md }, sectionHeading: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }, sectionTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' }, counter: { color: colors.accent, fontSize: textScale.body, fontWeight: '700' },
  offers: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }, offer: { flex: 1, minWidth: 220 }, offerSelected: { backgroundColor: colors.accentSurface, borderColor: colors.accent }, offerHeading: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, justifyContent: 'space-between' }, offerTitle: { color: colors.text, fontSize: textScale.body, fontWeight: '700' }, selected: { color: colors.accent, fontSize: textScale.meta, fontWeight: '700', letterSpacing: 1 }, price: { color: colors.accentStrong, fontSize: textScale.body, fontWeight: '700', marginVertical: spacing.sm },
  detail: { color: colors.textMuted, fontSize: textScale.label, lineHeight: 20 }, device: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }, deviceCopy: { flex: 1, minWidth: 0 }, deviceName: { color: colors.text, fontSize: textScale.body, fontWeight: '700', marginBottom: spacing.xs },
});
