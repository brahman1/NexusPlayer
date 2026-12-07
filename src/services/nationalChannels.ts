import type { LiveStation } from './liveCatalog';
import { LAST_TNT_NUMBER, tntNumber } from './tntNumbers';

/**
 * The main national channels of the countries whose viewers most often ask for them, in the order a
 * viewer of that country expects them (public channels first). France keeps its TNT numbering.
 * Matched on the exact channel name only, like the TNT: « RTL TVI » is national, « RTL TVI +1 » is not.
 */
const NATIONAL: Record<string, string[][]> = {
  BE: [['La Une', 'RTBF La Une', 'RTBF 1'], ['Tipik', 'La Deux', 'RTBF Tipik'], ['La Trois', 'RTBF La Trois'], ['RTL TVI', 'RTL-TVI', 'RTLTVI'],
    ['Club RTL'], ['Plug RTL', 'Plug TV'], ['LN24'], ['AB3'], ['BX1'], ['VRT 1', 'Een', 'Eén', 'VRT Een'], ['Canvas', 'VRT Canvas'], ['VTM'], ['Play4', 'Vier']],
  DZ: [['ENTV', 'Programme National', 'EPTV', 'Algerie 1', 'TV1 Algerie'], ['Canal Algerie', 'Algerie 2', 'TV2 Algerie'], ['Algerie 3', 'TV3 Algerie'],
    ['TV4 Tamazight', 'Algerie 4', 'Tamazight TV4'], ['TV5 Coran', 'Algerie 5', 'Coran TV5'], ['Algerie 6'], ['Algerie 7'], ['Algerie 8'], ['Algerie 9'],
    ['Echourouk TV', 'Echorouk TV', 'Echourouk'], ['Ennahar TV', 'Ennahar'], ['El Bilad TV', 'El Bilad'], ['Dzair TV'], ['Samira TV'], ['El Hayat TV'], ['Beur TV']],
  MA: [['Al Aoula', 'Al Aoula TV', 'Alaoula'], ['2M', '2M Maroc', '2M Monde'], ['Arryadia', 'Arriadia'], ['Athaqafia', 'Assadissa'], ['Al Maghribia', 'Almaghribia'],
    ['Tamazight TV', 'Tamazight'], ['Laayoune TV'], ['Medi 1 TV', 'Medi1 TV', 'Medi 1'], ['Chada TV']],
  TN: [['Wataniya 1', 'El Wataniya 1', 'Al Wataniya 1', 'Watania 1', 'Tunisie 1'], ['Wataniya 2', 'El Wataniya 2', 'Watania 2'], ['Hannibal TV', 'Hannibal'],
    ['Nessma', 'Nessma TV'], ['Attessia', 'Attessia TV'], ['El Hiwar Ettounsi', 'Elhiwar Ettounsi', 'Al Hiwar Ettounsi'], ['Carthage+', 'Carthage Plus'], ['Tunisna TV']],
};
/** Places in a country's list, read as TNT numbers: the first channels of the list come first. */
const LAST_PLACE = Math.max(LAST_TNT_NUMBER, ...Object.values(NATIONAL).map((list) => list.length));
const key = (name: string) => name.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z\d+]/gi, '').toLowerCase();
const PLACES = new Map(Object.entries(NATIONAL).map(([country, list]) =>
  [country, new Map(list.flatMap((names, index) => names.map((name) => [key(name), index + 1] as const)))] as const));

const known = new WeakMap<object, string>();

/**
 * The national channel of one of the chosen countries, with its place (from 1) in that country's list; null
 * for any other channel. A channel of another country never takes the place of a channel of the same name here.
 */
export function nationalPlace(station: Pick<LiveStation, 'name' | 'country'>, countries: readonly string[]) {
  if (!countries.length || station.name.length > 32) return null;
  let best: { country: string; place: number } | null = null;
  for (const country of countries) {
    if (station.country && station.country !== country) continue;
    const place = country === 'FR' ? tntNumber(station) : PLACES.get(country)?.get(cachedKey(station)) ?? null;
    if (place !== null && (best === null || place < best.place)) best = { country, place };
  }
  return best;
}

/** The languages a country's channels are mostly in: a channel of unknown language is taken to speak them. */
const COUNTRY_LANGUAGES: Record<string, string[]> = {
  BE: ['fr', 'nl', 'de'], CA: ['en', 'fr'], CH: ['fr', 'de', 'it'], DZ: ['ar', 'fr', 'ber', 'kab'], EG: ['ar'], ES: ['es'], FR: ['fr'], GB: ['en'],
  DE: ['de'], IT: ['it'], LB: ['ar', 'fr'], LU: ['fr', 'de', 'lb'], MA: ['ar', 'fr', 'ber'], NL: ['nl'], PT: ['pt'], SA: ['ar'], SN: ['fr', 'wo'],
  TN: ['ar', 'fr'], TR: ['tr'], US: ['en'],
};

/** True when a channel of this country may speak one of these languages (always, for a country not listed). */
export function countrySpeaks(country: string, languages: readonly string[]) {
  const spoken = COUNTRY_LANGUAGES[country];
  return !spoken || spoken.some((language) => languages.includes(language));
}

function cachedKey(station: Pick<LiveStation, 'name'>) {
  let value = known.get(station);
  if (value === undefined) known.set(station, value = key(station.name));
  return value;
}

export { LAST_PLACE as LAST_NATIONAL_PLACE };
