import { Platform } from 'react-native';
import { startSpatialNavigation } from './spatialNavigation.web';
import { isBackKey, registerRemoteKeys } from './tv.web';

/**
 * The TV web app: on a Samsung (Tizen) or LG (webOS) TV, the screens take their TV layout and the remote
 * drives them. `?tv=1` tries it in a desktop browser. Run before any screen module reads `Platform.isTV`.
 */
export function isTvBrowser(userAgent: string, search: string) {
  return /\b(Tizen|Web0S|webOS|SMART-TV|SmartTV)\b/i.test(userAgent) || /[?&]tv=1\b/.test(search);
}

if (typeof window !== 'undefined' && window.location && isTvBrowser(navigator.userAgent, window.location.search)) {
  (Platform as { isTV?: boolean }).isTV = true;
  registerRemoteKeys();
  startSpatialNavigation();
  // The remote's Back key goes back one screen (the browser history the router keeps); on the first screen
  // the TV's own Back closes the app.
  window.addEventListener('keydown', (event) => {
    if (!isBackKey(event)) return;
    event.preventDefault();
    if (window.history.length > 1) window.history.back();
    else (globalThis as { tizen?: { application?: { getCurrentApplication(): { exit(): void } } } }).tizen?.application?.getCurrentApplication().exit();
  });
}
