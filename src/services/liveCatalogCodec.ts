import { isContentThemeId } from './contentTaxonomy';
import type { LiveStation, LiveVariant, VariantDerivation } from './liveCatalog';

/**
 * The saved channel catalog, compact. Saved as objects, a large catalog took 49 MB (34,000 stations): every
 * channel repeated its keys, its source, folder, country and language names, and what a rebuild derives
 * again from (`derivation`). A station or a channel is now an array in a fixed order and the repeated names
 * are numbers into a table of the header. The derivations follow in parts of their own: a launch reads the
 * stations only, a rebuild after a synchronization reads the derivations (`readDerivations`). Reading it
 * back builds the same objects (`liveCatalogCodec.test.ts`).
 */
export type LiveCatalogHeader<Source> = { sources: Source[]; streamCount: number };
type Header<Source> = LiveCatalogHeader<Source> & { format: number; strings: string[]; stationParts: number };

/** Version of the format: part of the catalog's revision, so a catalog saved by another one is built again. */
export const LIVE_CATALOG_FORMAT = 3;
/** About 1 MB of text per part with a large provider. */
const STATIONS_PER_PART = 2000;

type Text = string | null;
type Table = { strings: string[]; index: Map<string, number> };
const intern = (table: Table, value: Text | undefined) => {
  if (value == null) return null;
  let at = table.index.get(value);
  if (at === undefined) { at = table.strings.length; table.strings.push(value); table.index.set(value, at); }
  return at;
};
const named = (strings: readonly string[], at: unknown): Text => {
  if (at === null || at === undefined) return null;
  const value = strings[at as number];
  if (typeof value !== 'string') throw new Error('Unknown string');
  return value;
};
const text = (value: unknown): string => {
  if (typeof value !== 'string') throw new Error('Not a text');
  return value;
};
const nullableText = (value: unknown): Text => value === null ? null : text(value);
const QUALITIES: readonly unknown[] = [null, '4k', 'fhd', 'hd', 'sd'];
const quality = (value: Text) => {
  if (!QUALITIES.includes(value)) throw new Error('Unknown quality');
  return value as LiveVariant['quality'];
};
const theme = (value: Text) => {
  if (!isContentThemeId(value)) throw new Error('Unknown theme');
  return value;
};

function encodeVariant(variant: LiveVariant, station: LiveStation, table: Table) {
  return [variant.id, intern(table, variant.playlistId), intern(table, variant.sourceName), intern(table, variant.sourceKind), intern(table, variant.categoryName),
    variant.name, variant.tvgId, variant.tvgName, variant.logoUrl === station.logoUrl ? 0 : variant.logoUrl, intern(table, variant.country), intern(table, variant.language),
    variant.isFavorite ? 1 : 0, variant.lastWatchedAt, variant.providerOrder === undefined ? false : variant.providerOrder, intern(table, variant.quality),
    variant.displayName === station.name ? 0 : variant.displayName, variant.searchText, intern(table, variant.classification)];
}

function encodeStation(station: LiveStation, table: Table) {
  return [station.id, station.name, intern(table, station.network), intern(table, station.theme), intern(table, station.country), station.logoUrl, station.searchText,
    station.sortKey, station.isFavorite ? 1 : 0, station.lastWatchedAt, station.variants.map((variant) => encodeVariant(variant, station, table))];
}

const encodeDerivation = (id: string, derivation: VariantDerivation, table: Table) => [id, derivation[0], intern(table, derivation[1]), intern(table, derivation[2]),
  intern(table, derivation[3]), intern(table, derivation[4]), derivation[5], derivation[6], derivation[7]];

/** The header (sources, channel count, string table), the stations a part at a time, then their derivations. */
export function encodeLiveCatalog<Source>(catalog: LiveCatalogHeader<Source> & { stations: LiveStation[] }) {
  const table: Table = { strings: [], index: new Map() };
  const stationParts: string[] = [], derivationParts: string[] = [];
  for (let offset = 0; offset < catalog.stations.length; offset += STATIONS_PER_PART) {
    const stations = catalog.stations.slice(offset, offset + STATIONS_PER_PART);
    stationParts.push(JSON.stringify(stations.map((station) => encodeStation(station, table))));
    const derivations: unknown[] = [];
    for (const station of stations) for (const variant of station.variants) if (variant.derivation) derivations.push(encodeDerivation(variant.id, variant.derivation, table));
    derivationParts.push(JSON.stringify(derivations));
  }
  const header: Header<Source> = { format: LIVE_CATALOG_FORMAT, sources: catalog.sources, streamCount: catalog.streamCount, strings: table.strings, stationParts: stationParts.length };
  return [JSON.stringify(header), ...stationParts, ...derivationParts];
}

function readHeader<Source>(part: string): Header<Source> | null {
  const header = JSON.parse(part) as Header<Source> | null;
  return header && header.format === LIVE_CATALOG_FORMAT && Array.isArray(header.strings) && Number.isSafeInteger(header.stationParts)
    && Array.isArray(header.sources) && Number.isSafeInteger(header.streamCount) ? header : null;
}

// Read back in a loop with object literals of a fixed shape: on a TV without JIT, a dynamic key per field
// would cost more than the parse itself. The checks are those the former format ran over the whole catalog
// once read (0.09 s on a TV emulator), made while each field is read.
function decodeVariant(row: unknown[], station: LiveStation, strings: readonly string[]): LiveVariant {
  const variant: LiveVariant = {
    id: text(row[0]), playlistId: text(named(strings, row[1])), sourceName: text(named(strings, row[2])), categoryName: text(named(strings, row[4])),
    name: text(row[5]), tvgId: nullableText(row[6]), tvgName: nullableText(row[7]), logoUrl: row[8] === 0 ? station.logoUrl : nullableText(row[8]),
    country: named(strings, row[9]), language: named(strings, row[10]), isFavorite: row[11] === 1, lastWatchedAt: nullableText(row[12]),
    quality: quality(named(strings, row[14])), displayName: row[15] === 0 ? station.name : text(row[15]), searchText: text(row[16]),
  };
  const sourceKind = named(strings, row[3]);
  if (sourceKind !== null) variant.sourceKind = sourceKind;
  // Left out of the record (`false`) or unknown (`null`).
  if (row[13] !== false) variant.providerOrder = row[13] as number | null;
  const classification = named(strings, row[17]);
  if (classification !== null) variant.classification = classification;
  return variant;
}

function decodeStations(part: string, strings: readonly string[], stations: LiveStation[], ids: Set<string>) {
  const rows = JSON.parse(part) as unknown[][];
  if (!Array.isArray(rows)) throw new Error('Not a part');
  for (const row of rows) {
    const station: LiveStation = {
      id: text(row[0]), name: text(row[1]), network: named(strings, row[2]), theme: theme(named(strings, row[3])),
      country: named(strings, row[4]), logoUrl: nullableText(row[5]), searchText: text(row[6]), sortKey: text(row[7]),
      isFavorite: row[8] === 1, lastWatchedAt: nullableText(row[9]), variants: [],
    };
    for (const coded of row[10] as unknown[][]) {
      const variant = decodeVariant(coded, station, strings);
      if (ids.has(variant.id)) throw new Error('Channel saved twice');
      ids.add(variant.id);
      station.variants.push(variant);
    }
    if (!station.variants.length) throw new Error('Station without channel');
    stations.push(station);
  }
}

/**
 * Reads back the stations `encodeLiveCatalog` saved, a part at a time as they arrive: `add` answers whether
 * it wants the next part (the derivations after them are left), `finish` gives the catalog, or null when it
 * is not of this format or a part does not read back. `ms`: time spent decoding.
 */
export function liveCatalogDecoder<Source>() {
  let header: Header<Source> | null = null;
  let failed = false, parts = 0;
  const stations: LiveStation[] = [];
  const ids = new Set<string>();
  const decoder = {
    ms: 0,
    add(part: string): boolean {
      if (failed) return false;
      const at = Date.now();
      try {
        if (parts++ === 0) failed = !(header = readHeader<Source>(part));
        else if (parts > header!.stationParts + 1) failed = true;
        else decodeStations(part, header!.strings, stations, ids);
      } catch { failed = true; }
      decoder.ms += Date.now() - at;
      return !failed && parts <= header!.stationParts;
    },
    finish(): (LiveCatalogHeader<Source> & { stations: LiveStation[] }) | null {
      return failed || !header || parts !== header.stationParts + 1 || ids.size !== header.streamCount ? null
        : { sources: header.sources, streamCount: header.streamCount, stations };
    },
  };
  return decoder;
}

/** The catalog saved by `encodeLiveCatalog` (its stations), or null when it is not of this format or does not read back. */
export function decodeLiveCatalog<Source>(parts: readonly string[]) {
  const decoder = liveCatalogDecoder<Source>();
  for (const part of parts) if (!decoder.add(part)) break;
  return decoder.finish();
}

/**
 * The derivations saved with a catalog, by channel id. `read(from, consume)` reads the saved parts from
 * index `from` on, until `consume` answers false, as `liveCatalogSnapshot.readEach` does; null when they
 * do not read back.
 */
export async function readDerivations(read: (from: number, consume: (part: string) => boolean) => Promise<boolean>) {
  try {
    let header: Header<unknown> | null = null;
    if (!await read(0, (part) => { header = readHeader(part); return false; })) return null;
    if (!header) return null;
    const { strings, stationParts } = header as Header<unknown>;
    const derivations = new Map<string, VariantDerivation>();
    let parts = 0;
    const complete = await read(stationParts + 1, (part) => {
      for (const row of JSON.parse(part) as unknown[][]) {
        derivations.set(text(row[0]), [text(row[1]), named(strings, row[2]), named(strings, row[3]), named(strings, row[4]) as VariantDerivation[3],
          named(strings, row[5]), text(row[6]), text(row[7]), text(row[8])]);
      }
      return ++parts < stationParts;
    });
    return complete && parts === stationParts ? derivations : null;
  } catch {
    return null;
  }
}
