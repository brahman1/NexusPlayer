import { render } from '@testing-library/react-native';
import TabLayout from '../app/(tabs)/_layout';
import { initializeAppLanguage } from '../i18n';
import type { ReactNode } from 'react';
const mockScreens: { name: string; options: { href?: null; title?: string } }[] = [];
jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 24 }) }));
jest.mock('expo-router', () => {
  const Tabs = ({ children }: { children: ReactNode }) => children;
  Tabs.Screen = function TabScreen(props: typeof mockScreens[number]) { mockScreens.push(props); return null; };
  return { Tabs };
});
it.each(['fr', 'en'] as const)('exposes exactly five stable mobile destinations in %s', async (language) => {
  initializeAppLanguage(language); mockScreens.length = 0;
  const screen = await render(<TabLayout />);
  const visible = mockScreens.filter((item) => item.options.href !== null);
  expect(visible.map((item) => item.name)).toEqual(['index', 'live', 'explore', 'search', 'my-list']);
  expect(visible.find((item) => item.name === 'explore')?.options.title).toBe(language === 'fr' ? 'Films & Séries' : 'Movies & Series');
  // Profile, sources and settings open from the avatar at the top of Home.
  expect(mockScreens.find((item) => item.name === 'more')?.options.href).toBeNull();
  expect(mockScreens.find((item) => item.name === 'movies')).toBeDefined();
  await screen.unmount(); initializeAppLanguage('fr');
});
