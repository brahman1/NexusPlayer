import type { LiveStation } from './liveCatalog';

/**
 * French national free-to-air channels (TNT) and their numbers, from the Arcom numbering plan in force
 * since 6 June 2025 (arcom.fr, « Nouvelle numérotation des chaînes de la TNT à compter du 6 juin 2025 »).
 * Former names of the same channels still used by providers (L’Équipe 21, NT1, HD1, Numéro 23) are kept.
 * Matched on the exact channel name only: « France 3 Alpes » or « TF1+1 » keep no TNT number.
 */
const PLAN: [number, string[]][] = [
  [1, ['TF1']], [2, ['France 2']], [3, ['France 3']], [4, ['France 4']], [5, ['France 5']], [6, ['M6']], [7, ['Arte']],
  [8, ['La Chaîne parlementaire', 'LCP', 'LCP AN', 'LCP Assemblée nationale', 'Public Sénat', 'LCP Public Sénat']],
  [9, ['W9']], [10, ['TMC']], [11, ['TFX', 'NT1']], [12, ['Gulli']], [13, ['BFM TV', 'BFMTV']], [14, ['CNEWS']], [15, ['LCI']],
  [16, ['Franceinfo', 'France Info', 'Franceinfo TV']], [17, ['CSTAR']], [18, ['CMI TV', 'T18']], [19, ['OFTV', 'Novo19', 'Novo 19']],
  [20, ['TF1 Séries Films', 'TF1 Series Films', 'HD1']], [21, ['L’Équipe', "L'Equipe", 'L’Équipe TV', 'La chaîne L’Équipe', 'L’Équipe 21']], [22, ['6ter']],
  [23, ['RMC Story', 'Numéro 23']], [24, ['RMC Découverte']], [25, ['Chérie 25']],
];
/** The last TNT number: the other channels of a numbered list come after it. */
export const LAST_TNT_NUMBER = 25;
const key = (name: string) => name.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z\d]/gi, '').toLowerCase();
const NUMBERS = new Map(PLAN.flatMap(([number, names]) => names.map((name) => [key(name), number] as const)));

// Each ranking asks for every channel of a catalog (tens of thousands): normalizing a name once is enough.
const known = new WeakMap<object, number | null>();

/** The TNT number of a French channel, from its name; null for any other channel. */
export function tntNumber(station: Pick<LiveStation, 'name' | 'country'>) {
  // No TNT name is longer: most of a big catalog is skipped before normalizing its name.
  if ((station.country && station.country !== 'FR') || station.name.length > 32) return null;
  let number = known.get(station);
  if (number === undefined) known.set(station, number = NUMBERS.get(key(station.name)) ?? null);
  return number;
}

/** A list numbers its channels like a French TV once it holds this many TNT channels. */
const TNT_LIST_MINIMUM = 3;

/**
 * The numbers of a zapping list. With French TNT channels in it, numbered like a TV: those first, by
 * their TNT number (TF1 1, France 2 2…), then the others from 26, in the list's order. Otherwise each
 * channel's place in the list. A TNT number is given once: a second TF1 goes with the others.
 */
export function numberChannels(stations: LiveStation[]): { stations: LiveStation[]; numbers: number[]; tnt: boolean } {
  const taken = new Map<number, LiveStation>();
  for (const station of stations) {
    const number = tntNumber(station);
    if (number !== null && !taken.has(number)) taken.set(number, station);
  }
  if (taken.size < TNT_LIST_MINIMUM) return { stations, numbers: stations.map((_, index) => index + 1), tnt: false };
  const first = [...taken].sort(([a], [b]) => a - b);
  const numbered = new Set(first.map(([, station]) => station));
  const others = stations.filter((station) => !numbered.has(station));
  return {
    stations: [...first.map(([, station]) => station), ...others],
    numbers: [...first.map(([number]) => number), ...others.map((_, index) => LAST_TNT_NUMBER + 1 + index)],
    tnt: true,
  };
}
