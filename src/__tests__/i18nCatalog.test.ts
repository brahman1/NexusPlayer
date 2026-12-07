import { compileCatalog, lookup } from '../i18n/catalog';
import { APP_LANGUAGES, deviceLanguage, localize, localeOf, isAppLanguage, isRightToLeft } from '../i18n';
import { airingLabel } from '../services/airingTime';
import { localizedCountryName, localizedLanguageName } from '../services/channelPresentation';
import { describeSubscription } from '../services/subscriptionStatus';

describe('language catalogs', () => {
  const catalog = compileCatalog({
    'Saving {0} channels…': 'حفظ {0} قناة…',
    '{0} channels{1}': 'X {0}{1}',
    '{0} channels ready · adding movies…': 'Y {0}',
    'Move {0} to {1}': 'B {1} A {0}',
    'Price (1.5) [x]': 'literal',
  });

  it('finds a text built with values through its template and puts the values back', () => {
    expect(lookup(catalog, 'Saving 44,920 channels…')).toBe('حفظ 44,920 قناة…');
  });

  it('keeps the order the translation gives the values', () => {
    expect(lookup(catalog, 'Move Sport to Favorites')).toBe('B Favorites A Sport');
  });

  it('prefers the most specific template', () => {
    expect(lookup(catalog, '120 channels ready · adding movies…')).toBe('Y 120');
    expect(lookup(catalog, '120 channels left')).toBe('X 120 left');
  });

  it('reads special characters of a key literally, and answers null for an unknown text', () => {
    expect(lookup(catalog, 'Price (1.5) [x]')).toBe('literal');
    expect(lookup(catalog, 'Price (1x5) [x]')).toBeNull();
    expect(lookup(catalog, 'Nothing like it')).toBeNull();
  });

  it('localizes French and English inline and Arabic from its catalog, else in English', () => {
    expect(localize('fr', 'Accueil', 'Home')).toBe('Accueil');
    expect(localize('en', 'Accueil', 'Home')).toBe('Home');
    expect(localize('ar', 'Accueil', 'Home')).toBe('الرئيسية');
    expect(localize('ar', 'Inconnu', 'Not in any catalog 42')).toBe('Not in any catalog 42');
  });

  it('knows the languages, their direction and their locale', () => {
    expect(isAppLanguage('ar')).toBe(true);
    expect(isAppLanguage('ja')).toBe(false);
    expect(isRightToLeft('ar')).toBe(true);
    expect(isRightToLeft('fr')).toBe(false);
    expect(localeOf('ar')).toBe('ar-u-nu-latn');
  });

  it('gives the labels built outside the screens in Arabic', () => {
    const now = new Date(2026, 11, 8, 12).getTime();
    expect(airingLabel(now + 86_400_000, null, now, 'ar')).toMatch(/^غدًا \d\d:\d\d$/);
    expect(localizedCountryName('MA', 'ar')).toBe('المغرب');
    expect(localizedLanguageName('fr', 'ar')).toBe('الفرنسية');
    const plan = describeSubscription({ state: 'active', expiresAt: now + 3 * 86_400_000, maxConnections: 2, activeConnections: null, trial: false, checkedAt: now }, 'ar', now);
    expect(plan.text).toMatch(/^ينتهي بعد 3 أيام، في .+ · 2 شاشات في آن واحد$/);
  });

  it('starts in the language of the device, else in English', () => {
    expect(deviceLanguage(['de-AT', 'en-US'])).toBe('de');
    expect(deviceLanguage(['pt_BR'])).toBe('pt');
    expect(deviceLanguage(['ja-JP', 'tr-TR'])).toBe('tr');
    expect(deviceLanguage(['ja-JP'])).toBe('en');
    expect(deviceLanguage([])).toBe('en');
  });

  it('gives every language its catalog, its locale and a translated text', () => {
    for (const language of APP_LANGUAGES) {
      expect(localeOf(language)).toMatch(/^[a-z]{2}-/);
      if (language !== 'en') expect(localize(language, 'Réglages', 'Settings')).not.toBe('Settings');
    }
    expect(localize('es', '', '3 results for “nba”')).toMatch(/3 .*nba/);
  });

  it('has a text in every language for every text of the app', () => {
    /* eslint-disable @typescript-eslint/no-require-imports -- the extraction script runs as it does by hand */
    const { execFileSync } = require('node:child_process') as { execFileSync(command: string, args: string[], options: { stdio: string }): unknown };
    const { join } = require('node:path') as { join(...parts: string[]): string };
    const { cwd, execPath } = process as unknown as { cwd(): string; execPath: string };
    expect(() => execFileSync(execPath, [join(cwd(), 'scripts', 'i18n-extract.cjs')], { stdio: 'pipe' })).not.toThrow();
  });
});
