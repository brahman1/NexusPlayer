import Ionicons from '@expo/vector-icons/Ionicons';
import { useScreenSize } from '../../theme/screen';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fontFor } from '../../components/NexusText';
import { useRailLayout } from '../../hooks/useRailLayout';
import { colors } from '../../theme/tokens';
import { useI18n } from '../../i18n';

const icons = {
  index: 'home-outline',
  live: 'tv-outline',
  movies: 'film-outline',
  series: 'albums-outline',
  more: 'person-circle-outline',
  explore: 'film-outline',
  search: 'search-outline',
  'my-list': 'bookmark-outline',
  library: 'library-outline',
  settings: 'settings-outline',
  'content-preferences': 'options-outline',
} as const;

export default function TabLayout() {
  const { tx } = useI18n();
  const insets = useSafeAreaInsets();
  const { narrow: compactLabels } = useScreenSize();
  // TVs and landscape tablets navigate with the side rail.
  const rail = useRailLayout();
  return (
    <Tabs
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: rail
          ? { display: 'none' }
          : {
              backgroundColor: colors.background,
              borderTopColor: colors.surfaceRaised,
              // Each tab keeps at least 48 dp of height for a thumb, above the system bar.
              height: 60 + insets.bottom,
              paddingBottom: Math.max(insets.bottom, 4),
              paddingTop: 4,
            },
        tabBarAllowFontScaling: true,
        tabBarHideOnKeyboard: true,
        tabBarLabelStyle: { fontSize: compactLabels ? 10 : 11, ...fontFor('600') },
        tabBarIcon: ({ color, size }) => (
          <Ionicons
            color={color}
            name={icons[route.name as keyof typeof icons] ?? 'ellipse-outline'}
            size={size}
          />
        ),
      })}
    >
      <Tabs.Screen name="index" options={{ title: tx('Accueil', 'Home') }} />
      <Tabs.Screen name="live" options={{ title: tx('Direct', 'Live') }} />
      <Tabs.Screen name="explore" options={{ title: tx('Films & Séries', 'Movies & Series') }} />
      <Tabs.Screen name="my-list" options={{ title: tx('Ma liste', 'My list') }} />
      <Tabs.Screen name="more" options={{ title: tx('Profil', 'Profile') }} />
      {/* Search sits at the top of each screen. */}
      <Tabs.Screen name="search" options={{ href: null }} />
      <Tabs.Screen name="movies" options={{ href: null }} />
      <Tabs.Screen name="series" options={{ href: null }} />
      <Tabs.Screen name="settings" options={{ href: null }} />
      <Tabs.Screen name="content-preferences" options={{ href: null }} />
      <Tabs.Screen name="guide" options={{ href: null }} />
      <Tabs.Screen name="library" options={{ href: null }} />
    </Tabs>
  );
}
