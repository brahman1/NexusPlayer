import type { PropsWithChildren } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors } from '../theme/tokens';
import { NexusSidebar } from './NexusNavigation';

type ScreenProps = PropsWithChildren<{ fullscreen?: boolean; navigation?: boolean }>;

// A plain graphite background: artwork and the amber accent carry the colour, not the screen.
export function NexusScreen({ children, fullscreen = false, navigation = false }: ScreenProps) {
  return (
    <SafeAreaView edges={fullscreen ? [] : ['top', 'left', 'right']} style={[styles.safeArea, fullscreen && styles.fullscreen]}>
      <View style={styles.row}>
        {navigation && <NexusSidebar />}
        <View style={styles.content}>{children}</View>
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
  fullscreen: { backgroundColor: '#000000' },
  content: {
    flex: 1,
    minWidth: 0,
  },
  row: { flex: 1, flexDirection: Platform.isTV ? 'row' : 'column' },
});
