import { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';

import { preferences } from '../storage/preferences';

/** True when the user asked for less motion, in the app's settings or the system's. */
export function useReducedMotion() {
  const [system, setSystem] = useState(false);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => active && setSystem(enabled)).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setSystem);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  const app = useSyncExternalStore(preferences.onReduceMotionChange, preferences.getReduceMotion);
  return system || app;
}
