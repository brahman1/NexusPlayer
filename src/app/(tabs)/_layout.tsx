import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fontFor } from '../../components/NexusText';
import { colors } from '../../theme/tokens';
import { useI18n } from '../../i18n';

const icons = {
  index: 'home-outline',
  live: 'radio-outline',
  movies: 'film-outline',
  series: 'albums-outline',
  more: 'grid-outline',
  explore: 'compass-outline',
  search: 'search-outline',
  'my-list': 'heart-outline',
  library: 'library-outline',
  settings: 'settings-outline',
  'content-preferences': 'options-outline',
} as const;

export default function TabLayout() {
  const { tx } = useI18n();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const compactLabels = width < 430;
  return (
    <Tabs
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: Platform.isTV
          ? { display: 'none' }
          : {
              backgroundColor: colors.surface,
              borderTopColor: colors.accentDeep,
              height: 58 + insets.bottom,
              paddingBottom: Math.max(insets.bottom, 6),
              paddingTop: 6,
            },
        tabBarAllowFontScaling: true,
        tabBarHideOnKeyboard: true,
        tabBarLabelStyle: { fontSize: compactLabels ? 10 : 12, ...fontFor('600') },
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
      <Tabs.Screen name="explore" options={{ title: tx('Explorer', 'Explore') }} />
      <Tabs.Screen name="my-list" options={{ title: tx('Favoris', 'Favorites') }} />
      <Tabs.Screen name="search" options={{ title: tx('Recherche', 'Search') }} />
      <Tabs.Screen name="movies" options={{ href: null }} />
      <Tabs.Screen name="series" options={{ href: null }} />
      <Tabs.Screen name="more" options={{ href: null }} />
      <Tabs.Screen name="settings" options={{ href: null }} />
      <Tabs.Screen name="content-preferences" options={{ href: null }} />
      <Tabs.Screen name="guide" options={{ href: null }} />
      <Tabs.Screen name="library" options={{ href: null }} />
    </Tabs>
  );
}
