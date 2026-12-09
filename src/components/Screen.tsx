import type { PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';
import { TVFocusGuideView } from '../platform/tv';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useRailLayout } from '../hooks/useRailLayout';
import { colors } from '../theme/tokens';
import { BackgroundActivityBar } from './BackgroundActivityBar';
import { NexusSidebar } from './NexusNavigation';

type ScreenProps = PropsWithChildren<{ fullscreen?: boolean; navigation?: boolean }>;

// A plain deep-black background: artwork carries the colour, not the screen.
export function NexusScreen({ children, fullscreen = false, navigation = false }: ScreenProps) {
  const rail = useRailLayout();
  return (
    <SafeAreaView edges={fullscreen ? [] : ['top', 'left', 'right']} style={[styles.safeArea, fullscreen && styles.fullscreen]}>
      <View style={[styles.column, rail && styles.row]}>
        {navigation && <NexusSidebar />}
        {/* Coming back from the rail lands on what had the focus here, not on the nearest card. */}
        <View style={styles.content}>
          <TVFocusGuideView autoFocus={rail} style={styles.content}>{children}</TVFocusGuideView>
          {/* Floats over the bottom of the page: it never pushes the content down. */}
          {navigation && <BackgroundActivityBar />}
        </View>
      </View>
    </SafeAreaView>
  );
}

export const Screen = NexusScreen;

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  fullscreen: { backgroundColor: colors.video },
  content: {
    flex: 1,
    minWidth: 0,
  },
  column: { flex: 1 },
  row: { flexDirection: 'row' },
});
