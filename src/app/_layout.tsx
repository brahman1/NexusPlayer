import { DarkTheme, Stack, ThemeProvider, usePathname } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { useTVEventHandler } from '../platform/tv';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppBootstrap } from '../components/AppBootstrap';
import { fontFor } from '../components/NexusText';
import { ToastHost } from '../components/Toast';
import { setCurrentScreen } from '../navigation/focusMemory';
import { noteSelectKey, readsSelectHold } from '../navigation/selectHold';
import { colors, typography } from '../theme/tokens';
import { useI18n } from '../i18n';
import { startupMark } from '../services/perfMarkers';
import { noteUserActivity } from '../services/foregroundWork';
export { RouteError as ErrorBoundary } from '../components/RouteError';

const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.accent,
    background: colors.background,
    card: colors.surface,
    text: colors.text,
    border: colors.border,
    notification: colors.accent,
  },
};

const touched = () => noteUserActivity();

export default function RootLayout() {
  const { tx } = useI18n();
  const pathname = usePathname();
  useEffect(() => setCurrentScreen(pathname), [pathname]);
  useEffect(() => startupMark('first-paint'), []);
  return (
    // Every touch, wherever it lands, holds background batches back for a moment (`foregroundWork.ts`).
    <GestureHandlerRootView onTouchEnd={touched} onTouchMove={touched} onTouchStart={touched} style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider value={navigationTheme}>
          <StatusBar style="light" />
          <AppBootstrap>
            <Stack
              screenOptions={{
                contentStyle: { backgroundColor: colors.background },
                // On TV the remote's Back key goes back and every screen shows its own title: no bar.
                headerShown: !Platform.isTV,
                headerStyle: { backgroundColor: colors.surface },
                headerTintColor: colors.text,
                headerBackButtonDisplayMode: 'minimal',
                headerTitleStyle: { fontSize: typography.mobile.sectionTitle, ...fontFor('700') },
              }}
            >
              <Stack.Screen name="index" options={{ headerShown: false }} />
              <Stack.Screen name="(tabs)" options={{ headerShown: false, title: tx('Accueil', 'Home') }} />
              <Stack.Screen name="add-playlist" options={{ title: tx('Ajouter une source', 'Add a source') }} />
              <Stack.Screen name="welcome" options={{ headerShown: false }} />
              <Stack.Screen name="ready" options={{ headerShown: false }} />
              <Stack.Screen name="matches" options={{ headerShown: false }} />
              <Stack.Screen name="playlist/[id]" options={{ title: tx('Chaînes', 'Channels') }} />
              <Stack.Screen name="player/[channelId]" options={{ title: tx('Lecture', 'Playback') }} />
              <Stack.Screen name="account" options={{ title: tx('Compte et abonnement', 'Account & subscription') }} />
              <Stack.Screen name="legal" options={{ title: tx('Confidentialité et informations légales', 'Privacy and legal information') }} />
            </Stack>
          </AppBootstrap>
          <ToastHost />
          {readsSelectHold && <SelectHoldReader />}
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** Reads how long the remote's OK is held, for long presses on Android TV (see selectHold). */
function SelectHoldReader() {
  useTVEventHandler((event) => { noteUserActivity(); noteSelectKey(event.eventType); });
  return null;
}
