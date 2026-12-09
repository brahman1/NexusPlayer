import * as ScreenOrientation from 'expo-screen-orientation';
import { Dimensions, Platform } from 'react-native';
import { breakpoints } from '../theme/screen';

/**
 * One place decides the screen's orientation. A phone keeps the app upright and turns only for the player
 * in full screen, as every IPTV app does: freeing the rotation on the way out left the whole app sideways.
 * A tablet follows the device; a TV never turns.
 */
let pending: Promise<unknown> = Promise.resolve();
const queue = (change: () => Promise<void>) => (pending = pending.catch(() => undefined).then(change).catch(() => undefined));

/** A phone: its short side is under the tablet width, whichever way it is held. */
export function isPhoneScreen() {
  const { width, height } = Dimensions.get('screen');
  return Math.min(width, height) < breakpoints.medium;
}

/** The player goes full screen: landscape. */
export function enterPlayerLandscape() {
  if (Platform.isTV) return Promise.resolve();
  return queue(() => ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE));
}

/** Back to the app: upright on a phone, free on a tablet. */
export function restoreAppOrientation() {
  if (Platform.isTV) return Promise.resolve();
  return queue(() => (isPhoneScreen() ? ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP) : ScreenOrientation.unlockAsync()));
}
