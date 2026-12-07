import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { Platform } from 'react-native';
import { experience } from '../storage/experience';

/**
 * The provider's guide weighs tens of megabytes: on a phone it waits for Wi-Fi, unless the viewer allows
 * mobile data. A TV is never on a metered connection the viewer pays for by the megabyte.
 */
export function guideAllowedOn(network: Pick<NetInfoState, 'type' | 'details' | 'isConnected'>, tv: boolean, mobileData: boolean) {
  if (tv || mobileData) return true;
  if (network.isConnected === false) return false;
  const metered = network.type === 'cellular' || (network.details as { isConnectionExpensive?: boolean } | null)?.isConnectionExpensive === true;
  return !metered;
}

export async function guideNetworkAllowed() {
  try { return guideAllowedOn(await NetInfo.fetch(), Platform.isTV, experience.get().guideOnMobileData); }
  // Without a reading of the connection, the guide is not held back.
  catch { return true; }
}

/** Calls `onUnmetered` each time the phone joins a connection the guide may use (Wi-Fi, Ethernet). */
export function onGuideNetwork(onUnmetered: () => void) {
  let allowed: boolean | null = null;
  return NetInfo.addEventListener((network) => {
    const now = guideAllowedOn(network, Platform.isTV, experience.get().guideOnMobileData);
    if (now && allowed === false) onUnmetered();
    allowed = now;
  });
}
