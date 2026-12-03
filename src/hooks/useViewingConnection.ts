import { useNetInfo } from '@react-native-community/netinfo';
import { Platform } from 'react-native';
import type { ViewingPreferences } from '../services/personalization';

export function useViewingConnection(dataMode: ViewingPreferences['dataMode']) {
  const network = useNetInfo();
  const metered = network.type === 'cellular' || network.details?.isConnectionExpensive === true;
  return { offline: network.isConnected === false, mode: dataMode === 'auto' ? metered ? 'saver' as const : Platform.isTV ? 'best' as const : 'auto' as const : dataMode };
}
