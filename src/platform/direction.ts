import { I18nManager } from 'react-native';
import { isRightToLeft, type AppLanguage } from '../i18n';
import { createKeyValueStore } from './keyValue';

const store = createKeyValueStore('nexus-direction');
const RELOADED_FOR = 'reloaded-for';

/**
 * Mirrors the screens for a language written from right to left. React Native reads the direction when the
 * app starts, so a change reloads it at once; one reload in a row per direction, so a system that keeps
 * its own direction never loops.
 */
export async function applyLanguageDirection(language: AppLanguage) {
  const rightToLeft = isRightToLeft(language);
  I18nManager.allowRTL(rightToLeft);
  I18nManager.forceRTL(rightToLeft);
  if (I18nManager.isRTL === rightToLeft) { store.remove(RELOADED_FOR); return; }
  const target = rightToLeft ? 'rtl' : 'ltr';
  if (store.getString(RELOADED_FOR) === target) return;
  store.set(RELOADED_FOR, target);
  const { reloadAppAsync } = await import('expo');
  await reloadAppAsync('Language direction changed');
}
