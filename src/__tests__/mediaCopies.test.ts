import { copySwitchNotice, MAX_MEDIA_COPIES, nextCopy, versionLabel, versionLabels } from '../services/mediaCopies';

const copies = ['vf-hd', 'vostfr', 'vf-sd', 'backup'].map((legacyId) => ({ legacyId }));

describe('media copies', () => {
  it('moves to the next copy not tried yet', () => {
    expect(nextCopy(copies, new Set(['vf-hd']))?.legacyId).toBe('vostfr');
    expect(nextCopy(copies, new Set(['vostfr']))?.legacyId).toBe('vf-hd');
  });

  it('stops after three copies, or when none is left', () => {
    expect(MAX_MEDIA_COPIES).toBe(3);
    expect(nextCopy(copies, new Set(['vf-hd', 'vostfr', 'vf-sd']))).toBeNull();
    expect(nextCopy([{ legacyId: 'only' }], new Set(['only']))).toBeNull();
  });

  it('names a copy by language and quality, else by source', () => {
    expect(versionLabel({ language: 'fr', quality: 'hd', sourceName: 'A' }, 'fr')).toMatch(/· HD$/);
    // Nothing declared: another version, not the subscription's name.
    expect(versionLabel({ language: null, quality: null, sourceName: 'Mon abonnement' }, 'fr')).toBe('Autre version');
    expect(versionLabels([{ language: 'fr', quality: null, sourceName: 'Mon abonnement' }, { language: null, quality: null, sourceName: 'Mon abonnement' }, { language: null, quality: null, sourceName: 'Mon abonnement' }], 'fr')).toEqual(['Français', 'Autre version', 'Autre version 2']);
  });

  it('says which copy failed and which one plays, or "another version" when only the source tells them apart', () => {
    const copy = (language: string | null, quality: string | null) => ({ legacyId: 'x', language, quality, sourceName: 'Catalogue' });
    expect(copySwitchNotice(copy('fr', null), copy('en', 'hd'), 'fr')).toBe('Français indisponible, passage en Anglais · HD');
    expect(copySwitchNotice(copy('fr', null), copy(null, null), 'fr')).toBe('Français indisponible, passage à une autre version');
    expect(copySwitchNotice(null, copy(null, '4k'), 'en')).toBe('This version unavailable, switching to 4K');
  });
});

it('tells apart two versions that would read the same', () => {
  const de = (sourceName: string) => ({ language: 'de', quality: null, sourceName });
  expect(versionLabels([{ language: 'fr', quality: null, sourceName: 'A' }, de('A'), de('A')], 'fr')).toEqual(['Français', 'Allemand', 'Allemand 2']);
  expect(versionLabels([de('Abonnement 1'), de('Abonnement 2')], 'fr')).toEqual(['Allemand · Abonnement 1', 'Allemand · Abonnement 2']);
  expect(versionLabels([de('A'), { language: 'de', quality: 'hd', sourceName: 'A' }], 'fr')).toEqual(['Allemand', 'Allemand · HD']);
});

it('names a Swedish version without the display names Hermes lacks', () => {
  expect(versionLabel({ language: 'sv', quality: null, sourceName: '' }, 'fr')).toBe('Suédois');
});
