import { Platform } from 'react-native';

let heldAt: number | null = null;

/**
 * Notes the remote's OK key as React Native for Android TV reports it: `select` on release after a
 * short press; `longSelect` once OK has been held about 300 ms, then again on release. A focused card
 * only gets its press, on release: whether OK was held is read from these events, which come first.
 */
export function noteSelectKey(type: string, at = Date.now()) {
  if (type === 'longSelect') heldAt = at;
  else if (type === 'select') heldAt = null;
}

/** Whether the OK just released was held: then a card's long press replaces its press. */
export function selectWasHeld(at = Date.now()) {
  return heldAt !== null && at - heldAt < 1_500;
}

/** Android TV needs the hold read from the keys; tvOS and touch screens report long presses themselves. */
export const readsSelectHold = Platform.OS === 'android' && Platform.isTV;
