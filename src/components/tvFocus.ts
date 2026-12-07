import type { View } from 'react-native';

/**
 * Moves the TV focus to a view now. react-native-tvos gives its views an imperative focus request: a
 * preferred focus alone is not taken once the remote has moved it, nor when the focused view goes away.
 */
export const focusOn = (view: View | null | undefined) => (view as unknown as { requestTVFocus?: () => void } | null | undefined)?.requestTVFocus?.();
