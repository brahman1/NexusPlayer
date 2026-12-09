import type { PropsWithChildren } from 'react';
import { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, type NativeEventSubscription, Platform, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';

import { runAutomaticSourceSync } from '../services/automaticSourceSync';
import { startupMark, watchMemory } from '../services/perfMarkers';
import { installImportTimings } from '../services/importTimings';
import { restoreAppOrientation } from '../services/orientation';
import { getAppLanguage, initializeAppLanguage, useI18n } from '../i18n';
import { applyLanguageDirection } from '../platform/direction';
import { initializeDatabase } from '../storage/database';
import { preferences } from '../storage/preferences';
import { colors, spacing, typography } from '../theme/tokens';
import { PrimaryButton } from './PrimaryButton';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { buildChannelIdentityIndex } from '../repositories/LiveCatalogRepository';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
import { catalogParental } from '../storage/catalogParental';
import { finishSourceRemovals } from '../repositories/sourceRemoval';
import { syncXtreamGuides } from '../services/xtreamGuide';
import { onGuideNetwork } from '../services/guideNetwork';
import { watchBackgroundWork } from '../services/backgroundWork';
import { checkXtreamSubscriptions } from '../services/xtreamImportService';
import { resumeInterruptedXtreamImports } from '../services/xtreamImportResume';
import { runDueMediaLoads, watchDueMediaLoads } from '../services/xtreamMedia';
import { vodEnrichment } from '../services/vodEnrichment';
import { checkNativeCore } from '../services/nativeCore';

// The steps of each import, kept for the Sources screen from the very first one.
installImportTimings();

const textScale = Platform.isTV ? typography.tv : typography.mobile;

type BootstrapStatus = 'loading' | 'ready' | 'error';

export function AppBootstrap({ children }: PropsWithChildren) {
  initializeAppLanguage(preferences.getLanguage());
  const { tx } = useI18n();
  const [status, setStatus] = useState<BootstrapStatus>('loading');

  // Arabic mirrors the screens; a direction left over from another language (or the system's) is set right.
  useEffect(() => { void applyLanguageDirection(getAppLanguage()).catch(() => undefined); }, []);

  useEffect(() => {
    let active = true;

    initializeDatabase()
      .then(() => {
        startupMark('database-ready');
        if (!active) return;
        setStatus('ready');
      })
      .catch(() => {
        if (__DEV__) console.error('Local database initialization failed');
        if (active) setStatus('error');
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (status !== 'ready') return;
    // A source removal interrupted by the app closing continues in the background.
    void finishSourceRemovals().catch(() => undefined);
    // Xtream guides older than six hours (or never downloaded) are read again.
    void syncXtreamGuides().catch(() => undefined);
    // The end date and screens of each subscription, read again twice a day at most.
    void checkXtreamSubscriptions().catch(() => undefined);
    // Preserve identities/state before an automatic refresh can remove old source rows.
    void aggregationRepository.ensure().then(async () => {
      // A first import the app was closed during goes on from its last saved section.
      await resumeInterruptedXtreamImports().catch(() => undefined);
      // Films and series chosen « now » and cut short, or « tonight » once 3 a.m. has passed.
      await runDueMediaLoads().catch(() => undefined);
      // Upgrades from a build without it: the live catalog's channel index is built once, in the background.
      void buildChannelIdentityIndex().catch(() => undefined);
      return runAutomaticSourceSync();
    }).catch(() => undefined).finally(() => {
      // Plot, genre and cast of the movies, read in the background once the catalog is in place.
      vodEnrichment.start();
    });
    // « Tonight » at 3 a.m. if the app is open then, or on the return to the app after it.
    const stopMediaWatch = watchDueMediaLoads();
    const unsubscribe = subscribeCatalogInvalidation(() => { void aggregationRepository.ensure().catch(() => undefined); });
    // A guide held back on mobile data is downloaded once the phone is back on Wi-Fi.
    const stopNetwork = onGuideNetwork(() => void syncXtreamGuides().catch(() => undefined));
    // An import or a classification goes on once the viewer leaves the app (Android: a notification says so).
    const stopBackgroundWork = watchBackgroundWork();
    // The heap in logcat when it moves by 16 MB: what an import or a long session leaves behind.
    const stopMemory = watchMemory();
    // A phone shows the app upright; only the player in full screen turns it.
    void restoreAppOrientation();
    // The Rust core, loaded after the first screen: `perf:app:core` in logcat.
    checkNativeCore();
    const appStateSubscription: NativeEventSubscription = AppState.addEventListener(
      'change',
      (nextState) => {
        if (nextState === 'active') {
          void runAutomaticSourceSync().catch(() => undefined);
          // A guide download that failed (a locked database, a stalled connection) is not left for the next start.
          void syncXtreamGuides({ retryFailed: true }).catch(() => undefined);
        }
        else if (nextState === 'background') catalogParental.lock();
      },
    );
    return () => { unsubscribe(); stopMediaWatch(); stopNetwork(); stopBackgroundWork(); stopMemory(); appStateSubscription.remove(); };
  }, [status]);

  const retry = async () => {
    setStatus('loading');

    try {
      await initializeDatabase();
      setStatus('ready');
    } catch {
      if (__DEV__) console.error('Local database initialization failed');
      setStatus('error');
    }
  };

  if (status === 'ready') {
    return children;
  }

  return (
    <View style={styles.container}>
      {status === 'loading' ? (
        <>
          <ActivityIndicator color={colors.accent} size="large" />
          <Text style={styles.message}>{tx('Préparation de NexusPlayer…', 'Preparing NexusPlayer…')}</Text>
        </>
      ) : (
        <>
          <Text style={styles.title}>{tx('Impossible d’ouvrir les données locales', 'Unable to open local data')}</Text>
          <Text style={styles.message}>
            {tx('Vos données n’ont pas été supprimées. Réessayez l’initialisation.', 'Your data has not been deleted. Try initializing again.')}
          </Text>
          <PrimaryButton autoFocus label={tx('Réessayer', 'Try again')} onPress={() => void retry()} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    backgroundColor: colors.background,
    flex: 1,
    justifyContent: 'center',
    padding: spacing.xl,
  },
  title: {
    color: colors.text,
    fontSize: textScale.pageTitle,
    fontWeight: '800',
    marginBottom: spacing.sm,
    textAlign: 'center',
  },
  message: {
    color: colors.textMuted,
    fontSize: textScale.body,
    lineHeight: 24,
    marginBottom: spacing.lg,
    marginTop: spacing.md,
    textAlign: 'center',
  },
});
