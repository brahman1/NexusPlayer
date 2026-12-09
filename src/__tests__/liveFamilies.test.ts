import { prefixLanguage } from '../services/channelPresentation';
import { detectQuality } from '../services/contentTaxonomy';
import { createLiveCatalogIndex, type LiveRecord, type LiveStation } from '../services/liveCatalog';
import { defaultFamilyMember, familyVersionLabels, groupLiveFamilies, MAX_FAMILY_VERSIONS } from '../services/liveFamilies';
import { isDeadEventName, withoutDeadEvents } from '../services/sportEvents';

let next = 0;
const record = (name: string, categoryName: string, extra: Partial<LiveRecord> = {}): LiveRecord => ({
  id: `c${++next}`, playlistId: 'p', sourceName: 'Source', sourceKind: 'xtream', categoryName, name, tvgId: null, tvgName: null, logoUrl: null,
  country: null, language: null, isFavorite: false, lastWatchedAt: null, ...extra,
});
const build = (records: LiveRecord[]) => { const index = createLiveCatalogIndex(); index.add(records); return index.finish(); };
const languageOf = (station: LiveStation) => station.variants[0]!.language;

describe('the language of a channel', () => {
  it('reads the country leading the group, then the name, and skips the shelves that are no language', () => {
    expect(prefixLanguage('SE| Sport')).toBe('sv');
    expect(prefixLanguage('|UK| Entertainment')).toBe('en');
    expect(prefixLanguage('VIP| FR| Cinéma')).toBe('fr');
    for (const shelf of ['VIP| Sports', 'TV: Sports', 'GOLD| Movies', 'NEXT| Events', 'RK| Kids', 'VO| Films', 'MEO| Desporto', 'JOYN| Shows', 'SAT| News', 'TUBI| Free']) expect(prefixLanguage(shelf)).toBeNull();
    // Belgium or Switzerland say nothing of the language by their code alone.
    expect(prefixLanguage('BE| Info')).toBeNull();
  });

  it('gives most channels a language from their group, and keeps what their own name says first', () => {
    const [nordic, arabicName] = [build([record('Kanal 5', 'SE| General')]), build([record('Sport Channel ARABIC', 'UK| Sports')])];
    expect(languageOf(nordic[0]!)).toBe('sv');
    expect(languageOf(arabicName[0]!)).toBe('ar');
  });

  it('reads a quality written in superscript letters, and leaves it out of the name', () => {
    expect(detectQuality('Sport 1ᴴᴰ')).toBe('hd');
    expect(detectQuality('Sport 1 ᶠᴴᴰ')).toBe('fhd');
    expect(detectQuality('Sport 1 ᵁᴴᴰ')).toBe('4k');
    const [station] = build([record('AR: BEIN SPORTS 1ᴴᴰ', 'AR| Sports')]);
    expect(station!.name).toBe('beIN Sports 1');
    expect(station!.variants[0]!.quality).toBe('hd');
  });
});

describe('a channel and its versions', () => {
  const stations = build([
    record('AR: BEIN SPORTS 1 HD', 'AR| Sports'),
    record('FR: BEIN SPORTS 1 FHD', 'FR| Sports'),
    record('ES: BEIN SPORTS 1', 'ES| Deportes'),
    record('FR: TF1', 'FR| Généralistes'),
  ]);

  it('gathers the Arabic, French and Spanish versions in one row, each still a channel of its own', () => {
    const families = groupLiveFamilies(stations);
    const bein = families.find((family) => family.members.length > 1)!;
    expect(bein.members.map(languageOf).sort()).toEqual(['ar', 'es', 'fr']);
    // Never merged: each version keeps its own stream, none is a fallback of another.
    expect(bein.members.every((member) => member.variants.length === 1)).toBe(true);
    expect(new Set(bein.members.map((member) => member.id)).size).toBe(3);
    expect(families).toHaveLength(2);
  });

  it('plays first the version watched last, else the viewer’s language, else the best quality', () => {
    const bein = groupLiveFamilies(stations).find((family) => family.members.length > 1)!;
    expect(languageOf(defaultFamilyMember(bein, ['es', 'fr']))).toBe('es');
    expect(languageOf(defaultFamilyMember(bein, ['de']))).toBe('fr');
    const watched = { ...bein, members: bein.members.map((member) => languageOf(member) === 'ar' ? { ...member, lastWatchedAt: '2026-12-09T20:00:00.000Z' } : member) };
    const chosen = defaultFamilyMember(watched, ['fr']);
    expect(languageOf(chosen)).toBe('ar');
    expect(familyVersionLabels(watched, chosen, ['fr'])).toEqual(['AR', 'FR', 'ES']);
  });

  it('leaves alone a name shared by too many channels, or versions that all read the same', () => {
    const generic = build(Array.from({ length: MAX_FAMILY_VERSIONS + 1 }, (_, at) => record('Sport 1', `${['SE', 'DK', 'NO', 'FI', 'DE', 'NL', 'PL', 'IT', 'PT'][at]}| Sports`)));
    expect(groupLiveFamilies(generic).every((family) => family.members.length === 1)).toBe(true);
  });
});

describe('event channels with nothing to watch', () => {
  const now = Date.parse('2026-12-06T19:00:00Z');
  it('are told by their name: an empty slot or an event over, not one announcing a match', () => {
    expect(isDeadEventName('NO EVENT STREAMING NOW - | 8K EXCLUSIVE | FR: SOCCER PPV 25', now)).toBe(true);
    expect(isDeadEventName('End | Team A vs. Team B | all | 06-12-2026 | 12:00 (GMT) | FR: SOCCER PPV 26', now)).toBe(true);
    expect(isDeadEventName('Next | Team C vs. Team D | Cup | 2026-12-06 | 21:00 (GMT) | FR: SOCCER PPV 23', now)).toBe(false);
    expect(isDeadEventName('beIN SPORTS 1', now)).toBe(false);
    expect(isDeadEventName('ENDED Team E vs. Team F Sun 06 Dec 09 00 EST US PPV 7', now)).toBe(true);
  });

  it('are skipped when zapping, except the one playing', () => {
    const stations = build([
      record('Next | Team C vs. Team D | Cup | 2026-12-06 | 21:00 (GMT) | US: EVENT PPV 1', 'US| Events'),
      record('ENDED Team E vs. Team F Sun 06 Dec 09 00 EST US PPV 2', 'US| Events'),
      record('NO EVENT STREAMING NOW - | US: EVENT PPV 3', 'US| Events'),
    ]);
    const [announced, ended, empty] = ['PPV 1', 'PPV 2', 'PPV 3'].map((key) => stations.find((station) => station.variants[0]!.name.includes(key))!);
    expect(withoutDeadEvents(stations, announced!.id, now).map((station) => station.id)).toEqual([announced!.id]);
    expect(withoutDeadEvents(stations, ended!.id, now).map((station) => station.id).sort()).toEqual([announced!.id, ended!.id].sort());
    expect(empty).toBeDefined();
  });
});
