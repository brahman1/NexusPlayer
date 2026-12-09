import { useRouter } from 'expo-router';

import { useRailLayout } from '../hooks/useRailLayout';
import { useI18n } from '../i18n';
import { RoundButton } from './ui';

/**
 * The avatar at the top of Home on phones: profile, sources and settings live behind it, which keeps
 * the tab bar to five destinations. TVs and tablets reach them from the rail.
 */
export function ProfileShortcut() {
  const router = useRouter();
  const rail = useRailLayout();
  const { tx } = useI18n();
  if (rail) return null;
  return <RoundButton icon="person-outline" label={tx('Profil, sources et réglages', 'Profile, sources and settings')} onPress={() => router.navigate('/(tabs)/more')} testID="profile-shortcut" />;
}
