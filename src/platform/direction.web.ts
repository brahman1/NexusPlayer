import { isRightToLeft, type AppLanguage } from '../i18n';

/** In the TV web app the page itself turns: the layout follows the document direction without a reload. */
export async function applyLanguageDirection(language: AppLanguage) {
  if (typeof document === 'undefined') return;
  document.documentElement.dir = isRightToLeft(language) ? 'rtl' : 'ltr';
  document.documentElement.lang = language;
}
