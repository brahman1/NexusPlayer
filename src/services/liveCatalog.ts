import { channelDisplayName, channelLanguageTag, inferChannelMetadata, naturalSortKey, prefixLanguage } from './channelPresentation';
import { classifyContentText, classifyLiveTheme, detectQuality, parseContentSearchIntent, type ContentQuality, type ContentThemeId } from './contentTaxonomy';
import { correctionKey, lookupChannel, type ChannelCorrections } from './channelDirectory';

export type LiveRecord = {
  id: string; playlistId: string; sourceName: string; categoryName: string;
  name: string; tvgId: string | null; tvgName: string | null; logoUrl: string | null;
  country: string | null; language: string | null; isFavorite: boolean; lastWatchedAt: string | null;
  sourceKind?: string;
  /** The channel's place in the provider's own list (Xtream `num`, M3U line), when known. */
  providerOrder?: number | null;
};
export type CatalogEvidence = { origin: 'personal' | 'directory' | 'name' | 'folder' | 'import' | 'unknown'; confidence: 'strong' | 'hint' | 'unknown' };
export type LiveVariant = LiveRecord & { quality: ContentQuality | null; displayName: string; searchText: string;
  /** Five compact evidence codes, avoiding five nested objects per imported stream. */
  classification?: string;
  /** What the build derived the channel from and into, saved with the catalog: see `VariantDerivation`. */
  derivation?: VariantDerivation };
/**
 * Station key, the row's own country and language, theme, network, search key, sort key and personal
 * correction: with the variant itself, all a later build needs to take an unchanged channel as it is
 * instead of deriving it again (a session's first build after a synchronization).
 */
export type VariantDerivation = [key: string, country: string | null, language: string | null, theme: ContentThemeId, network: string | null, searchText: string, sortKey: string, correction: string];
const EVIDENCE_ORIGINS = ['personal', 'directory', 'name', 'folder', 'import', 'unknown'] as const;
export function classificationEvidence(variant: LiveVariant, field: 'name' | 'language' | 'country' | 'theme' | 'quality'): CatalogEvidence {
  const index = ['name', 'language', 'country', 'theme', 'quality'].indexOf(field);
  const origin = EVIDENCE_ORIGINS[Number(variant.classification?.[index] ?? 5)] ?? 'unknown';
  return { origin, confidence: origin === 'unknown' ? 'unknown' : origin === 'personal' || origin === 'directory' ? 'strong' : 'hint' };
}
export type LiveStation = {
  id: string; name: string; network: string | null; theme: ContentThemeId; country: string | null;
  logoUrl: string | null; variants: LiveVariant[]; searchText: string; sortKey: string;
  isFavorite: boolean; lastWatchedAt: string | null;
};
export type LiveFilters = {
  query?: string; theme?: ContentThemeId; network?: string; country?: string; language?: string;
  quality?: ContentQuality; playlistId?: string; category?: string; favorites?: boolean; recent?: boolean;
  /** Only the channels of these countries (« Mes pays »): those of unknown country go too. */
  countries?: string[];
};
export type LiveFacet = { value: string; count: number };
export type LiveFacets = { themes: LiveFacet[]; networks: LiveFacet[]; countries: LiveFacet[]; languages: LiveFacet[]; qualities: LiveFacet[]; sources: LiveFacet[]; categories: LiveFacet[] };

const NETWORKS: [RegExp, string, ContentThemeId][] = [
  [/^beIN\b/i, 'beIN Sports', 'sports'], [/^Canal\+/i, 'Canal+', 'general'],
  [/^RMC\s*Sport/i, 'RMC Sport', 'sports'], [/^Sky\b/i, 'Sky', 'general'],
  [/^Eurosport\b/i, 'Eurosport', 'sports'], [/^ESPN\b/i, 'ESPN', 'sports'],
  [/^DAZN\b/i, 'DAZN', 'sports'], [/^TNT\s*Sports?\b/i, 'TNT Sports', 'sports'],
  [/^(?:TF1|TMC|TFX|LCI)\b/i, 'TF1', 'general'], [/^(?:M6|W9|6ter|Gulli)\b/i, 'M6', 'general'],
  [/^France\s*[2-5]\b|^France\s*(?:Info|Ô)\b/i, 'France Télévisions', 'general'],
  [/^BBC\b/i, 'BBC', 'general'], [/^CNN\b/i, 'CNN', 'news'], [/^BFM\b|^RMC\b/i, 'RMC BFM', 'news'],
  [/^Al\s*Jazeera\b|^الجزيرة/iu, 'Al Jazeera', 'news'],
  [/^MBC\b/i, 'MBC', 'general'], [/^OSN\b/i, 'OSN', 'entertainment'],
  [/^SSC\b/i, 'SSC', 'sports'], [/^Al\s*Kass\b|^الكأس/iu, 'Al Kass', 'sports'],
  [/^Abu\s*Dhabi\b|^أبوظبي/iu, 'Abu Dhabi', 'general'],
  [/^Movistar\b/i, 'Movistar+', 'general'], [/^Rai\b/i, 'Rai', 'general'],
  [/^TRT\b/i, 'TRT', 'general'], [/^ZDF\b/i, 'ZDF', 'general'],
  [/^(?:ENTV|Canal\s*Alg[eé]rie|Alg[eé]rie\s*\d|Programme\s*National)\b/i, 'EPTV', 'general'],
  [/^Echourouk\b|^الشروق/iu, 'Echourouk', 'general'], [/^Ennahar\b|^النهار/iu, 'Ennahar', 'news'],
  [/^Nick(?:elodeon|\s*Jr)?\b/i, 'Nickelodeon', 'kids'], [/^Disney\b/i, 'Disney', 'kids'],
  [/^Discovery\b/i, 'Discovery', 'documentary'], [/^National\s*Geographic\b|^Nat\s*Geo\b/i, 'National Geographic', 'documentary'],
];
const QUALITY_RANK: Record<ContentQuality, number> = { '4k': 4, fhd: 3, hd: 2, sd: 1 };

export function liveSearchKey(value: string) {
  if (/^[\x20-\x7E]*$/.test(value)) return value.replace(/[^a-z\d+]+/gi, ' ').toLowerCase().trim();
  return value.normalize('NFKD').replace(/[\u0300-\u036f\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/[^\p{L}\d+]+/gu, ' ').toLowerCase().trim();
}

/** What a channel row becomes in the catalog, kept with the inputs it was derived from. */
type DerivedChannel = { inputs: unknown[]; correction: string; variant: LiveVariant; id: string; name: string; network: string | null;
  theme: ContentThemeId; country: string | null; searchText: string; sortKey: string };
/**
 * Channels derived by the previous build, by channel id. Deriving a channel (names, directory, language,
 * country, quality, network, theme, search keys) is most of a build: a rebuild after an import only
 * derives the channels whose row or personal correction changed.
 */
export type LiveCatalogMemo = Map<string, DerivedChannel>;
const RECORD_INPUTS = ['playlistId', 'sourceName', 'sourceKind', 'categoryName', 'name', 'tvgId', 'tvgName', 'logoUrl', 'country', 'language', 'isFavorite', 'lastWatchedAt', 'providerOrder'] as const;

// Called for every channel of every build: no closure, no destructuring (each one costs a helper
// call once compiled for the TV, millions of them on a large catalog).
function networkOf(name: string) {
  for (const network of NETWORKS) if (network[0].test(name)) return network;
  return undefined;
}
function evidence(origin: CatalogEvidence['origin']) { return String(EVIDENCE_ORIGINS.indexOf(origin)); }
// The provider's position is not derived from: when only it moved (a channel removed upstream renumbers all
// the others), the channel keeps its derivation and takes the new position.
const ORDER_INPUT = RECORD_INPUTS.indexOf('providerOrder');
function inputsChanged(derived: DerivedChannel, record: LiveRecord) {
  for (let at = 0; at < RECORD_INPUTS.length; at++) if (at !== ORDER_INPUT && derived.inputs[at] !== (record[RECORD_INPUTS[at]!] ?? null)) return true;
  return false;
}
function withOrder<T extends { variant: LiveVariant }>(derived: T, record: LiveRecord): T {
  return (derived.variant.providerOrder ?? null) === (record.providerOrder ?? null) ? derived : { ...derived, variant: { ...derived.variant, providerOrder: record.providerOrder } };
}
function inputsOf(record: LiveRecord) { return RECORD_INPUTS.map((field) => record[field] ?? null); }
/** A channel saved by an earlier build, taken as it was when its row and correction have not changed. */
function restored(seed: LiveVariant | undefined, record: LiveRecord, correction: string): Omit<DerivedChannel, 'inputs' | 'correction'> | null {
  const derivation = seed?.derivation;
  if (!seed || !Array.isArray(derivation) || derivation.length !== 8 || derivation[7] !== correction) return null;
  // The variant carries the derived country and language: the row's own are in the derivation.
  if (derivation[1] !== (record.country ?? null) || derivation[2] !== (record.language ?? null)) return null;
  for (const field of RECORD_INPUTS) if (field !== 'country' && field !== 'language' && field !== 'providerOrder' && (seed[field] ?? null) !== (record[field] ?? null)) return null;
  return { variant: seed, id: derivation[0], name: seed.displayName, network: derivation[4], theme: derivation[3], country: seed.country, searchText: derivation[5], sortKey: derivation[6] };
}

/** `seeds`: variants of a catalog saved by this version with the same sources and corrections, by channel id. */
export function createLiveCatalogIndex(corrections: ChannelCorrections = {}, memo?: LiveCatalogMemo, seeds?: ReadonlyMap<string, LiveVariant>) {
  const stations = new Map<string, LiveStation>();
  const seenIds = new Set<string>();
  const categories = new Map<string, { country: string | null; language: string | null; prefixLanguage: string | null; quality: ContentQuality | null; theme: ContentThemeId; network: typeof NETWORKS[number] | undefined; search: string }>();
  function derive(record: LiveRecord, correction: ChannelCorrections[string] | undefined, correctionText: string): Omit<DerivedChannel, 'inputs' | 'correction'> {
    // Backup/codec labels are technical variants, while +1, regions and editions survive.
    const cleanName = channelDisplayName(record.name.replace(/\b(?:BACK[ -]?UP|HEVC|H\.?26[45])\b/gi, ' '));
    const reference = lookupChannel(cleanName);
    const name = correction?.name ?? reference?.name ?? cleanName;
    let category = categories.get(record.categoryName);
    if (!category) {
      const categoryName = channelDisplayName(record.categoryName);
      const metadata = inferChannelMetadata('', record.categoryName);
      category = { ...metadata, prefixLanguage: prefixLanguage(record.categoryName), theme: classifyContentText(record.categoryName).theme,
        quality: detectQuality(record.categoryName), network: networkOf(categoryName), search: liveSearchKey(record.categoryName) };
      categories.set(record.categoryName, category);
    }
    const metadata = inferChannelMetadata(record.name, '');
    const namedLanguage = channelLanguageTag(record.name);
    const namedQuality = detectQuality(record.name);
    const country = correction?.country !== undefined ? correction.country : metadata.country ?? category.country ?? (record.country === 'AR' && category.language === 'ar' ? null : record.country);
    const storedLanguage = record.country === 'AR' && category.language === 'ar' && record.language === 'es' ? 'ar' : record.language;
    // Xtream's imported language was historically inferred from country; it is not explicit audio metadata.
    // Last, the country code leading the group, then the name (`SE| `, `UK: `): two channels in three give
    // their language only that way.
    const prefixed = category.prefixLanguage ?? prefixLanguage(record.name);
    const language = correction?.language !== undefined ? correction.language
      : namedLanguage ?? category.language ?? (record.sourceKind === 'xtream' ? null : storedLanguage) ?? metadata.language ?? prefixed;
    const quality = namedQuality ?? category.quality;
    const network = networkOf(name) ?? (country === 'DZ' && /^TV\s*[1-9]\b/i.test(name) ? [/./, 'EPTV', 'general'] as typeof NETWORKS[number] : category.network);
    const namedTheme = classifyLiveTheme(name);
    const categoryTheme = category.theme;
    const theme = correction?.theme ?? reference?.theme ?? (namedTheme !== 'other' ? namedTheme : categoryTheme !== 'other' ? categoryTheme : network?.[2] ?? 'other');
    // Country and timeshift/edition remain part of the identity. Unknown and
    // unnamed stations are kept separate rather than guessing equivalence.
    const identity = name === 'Chaîne sans nom' ? record.id : liveSearchKey(name).replace(/\s/g, '');
    // beIN's Arabic/French feeds are distinct editorial editions, not merely
    // alternate audio tracks. Never turn them into interchangeable fallbacks.
    const id = JSON.stringify([country ?? `source:${record.playlistId}`, correction?.name ? [reference?.id, identity] : reference?.id ?? identity,
      language, record.tvgId?.trim().toLowerCase() || null,
      correction?.separate || name === 'Chaîne sans nom' ? record.id : null,
      // Unrecognized names only coalesce inside their original provider folder/source.
      reference ? null : [record.playlistId, record.categoryName]]);
    const variant: LiveVariant = { ...record, country, language, quality, displayName: name,
      classification: [
        evidence(correction?.name ? 'personal' : reference ? 'directory' : 'name'),
        evidence(correction?.language !== undefined ? 'personal' : !language ? 'unknown' : namedLanguage ? 'name' : category.language || (language === category.prefixLanguage && !metadata.language) ? 'folder' : 'import'),
        evidence(correction?.country !== undefined ? 'personal' : !country ? 'unknown' : metadata.country ? 'name' : category.country ? 'folder' : 'import'),
        evidence(correction?.theme ? 'personal' : reference ? 'directory' : namedTheme !== 'other' ? 'name' : categoryTheme !== 'other' ? 'folder' : theme === 'other' ? 'unknown' : 'name'),
        evidence(namedQuality ? 'name' : category.quality ? 'folder' : 'unknown'),
      ].join(''),
      searchText: `${liveSearchKey(`${name} ${record.name} ${record.tvgName ?? ''} ${record.tvgId ?? ''} ${reference?.network ?? network?.[1] ?? ''}`)} ${category.search}` };
    const derivedNetwork = reference?.network ?? network?.[1] ?? null, searchText = liveSearchKey(`${name} ${network?.[1] ?? ''}`), sortKey = naturalSortKey(name);
    variant.derivation = [id, record.country ?? null, record.language ?? null, theme, derivedNetwork, searchText, sortKey, correctionText];
    return { variant, id, name, network: derivedNetwork, theme, country, searchText, sortKey };
  }
  function add(records: LiveRecord[]) {
   for (const record of records) {
    if (seenIds.has(record.id)) continue;
    seenIds.add(record.id);
    const correction = corrections[correctionKey(record.playlistId, record.id)];
    const correctionText = correction ? JSON.stringify(correction) : '';
    let derived = memo?.get(record.id);
    if (!derived || derived.correction !== correctionText || inputsChanged(derived, record)) {
      const seed = restored(seeds?.get(record.id), record, correctionText);
      derived = { ...seed ? withOrder(seed, record) : derive(record, correction, correctionText), inputs: inputsOf(record), correction: correctionText };
      memo?.set(record.id, derived);
    } else if ((derived.variant.providerOrder ?? null) !== (record.providerOrder ?? null)) {
      derived = { ...withOrder(derived, record), inputs: inputsOf(record) };
      memo?.set(record.id, derived);
    }
    const { variant, id, theme } = derived;
    const current = stations.get(id);
    if (current) {
      current.variants.push(variant);
      current.isFavorite ||= record.isFavorite;
      if ((record.lastWatchedAt ?? '') > (current.lastWatchedAt ?? '')) current.lastWatchedAt = record.lastWatchedAt;
      current.logoUrl ||= record.logoUrl;
      if (current.theme === 'other' && theme !== 'other') current.theme = theme;
    } else {
      stations.set(id, { id, name: derived.name, network: derived.network, theme, country: derived.country,
        logoUrl: record.logoUrl, variants: [variant], isFavorite: record.isFavorite,
        lastWatchedAt: record.lastWatchedAt, searchText: derived.searchText, sortKey: derived.sortKey });
    }
   }
  }
  function finish() {
    // Channels gone since the previous build leave the memo.
    if (memo) for (const id of memo.keys()) if (!seenIds.has(id)) memo.delete(id);
    return [...withoutUnknownCopies(withoutSharedGuideIds(stations))].sort((a, b) => a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : a.id.localeCompare(b.id));
  }
  return { add, finish };
}

/** A copy of the station with the variants of another added: the stations built so far stay as they are. */
function joined(into: LiveStation, station: LiveStation, copy: boolean) {
  const target = copy ? { ...into, variants: [...into.variants] } : into;
  target.variants.push(...station.variants);
  target.isFavorite ||= station.isFavorite;
  if ((station.lastWatchedAt ?? '') > (target.lastWatchedAt ?? '')) target.lastWatchedAt = station.lastWatchedAt;
  target.logoUrl ||= station.logoUrl;
  if (target.theme === 'other' && station.theme !== 'other') target.theme = station.theme;
  return target;
}

// A guide id on this many different channels is the provider's filler, not the channel's.
const SHARED_GUIDE_CHANNELS = 3;
/**
 * A guide id a provider gives to unrelated channels (`01TV.fr` on TF1, France 4, Fuse and Sky Cinema; `TS` on
 * 155 channels) says nothing of which channel a copy is: it no longer keeps that copy apart (TF1 twice in the
 * list). The copy keeps the id itself, for the guide.
 */
function withoutSharedGuideIds(stations: ReadonlyMap<string, LiveStation>): ReadonlyMap<string, LiveStation> {
  const channels = new Map<string, Set<string>>();
  for (const station of stations.values()) {
    const parts = JSON.parse(station.id) as unknown[];
    if (typeof parts[3] !== 'string') continue;
    const names = channels.get(parts[3]) ?? new Set<string>();
    names.add(JSON.stringify(parts[1]));
    channels.set(parts[3], names);
  }
  const shared = new Set([...channels].filter(([, names]) => names.size >= SHARED_GUIDE_CHANNELS).map(([guide]) => guide));
  if (!shared.size) return stations;
  const result = new Map<string, LiveStation>();
  const copies = new Set<LiveStation>();
  for (const station of stations.values()) {
    const parts = JSON.parse(station.id) as unknown[];
    let id = station.id;
    if (typeof parts[3] === 'string' && shared.has(parts[3])) { parts[3] = null; id = JSON.stringify(parts); }
    const existing = result.get(id);
    if (!existing) { result.set(id, id === station.id ? station : { ...station, id }); continue; }
    const into = joined(existing, station, !copies.has(existing));
    copies.add(into);
    result.set(id, into);
  }
  return result;
}

const LANGUAGE = 2, GUIDE = 3;
/**
 * A copy of a channel that does not say its guide id or its language goes with the copy that does (`Automoto`
 * and `Automoto` with `automoto.fr`; `BE: FRANCE 4` with no language and France 4 in French): they keep copies
 * apart only when both say one and they differ. A copy without language stays alone when the channel comes
 * in several languages (beIN in French and in Arabic). The stations built so far are left as they are: more
 * channels may be added to them.
 */
function withoutUnknownCopies(stations: ReadonlyMap<string, LiveStation>): Iterable<LiveStation> {
  const list = [...stations.values()];
  const parts = list.map((station) => JSON.parse(station.id) as unknown[]);
  // The stations each id would be, with its language, its guide id or both left unknown.
  const wider = new Map<string, number[]>();
  parts.forEach((known, index) => {
    for (const fields of [[GUIDE], [LANGUAGE], [LANGUAGE, GUIDE]]) {
      if (fields.some((field) => known[field] === null)) continue;
      const key = JSON.stringify(known.map((value, at) => fields.includes(at) ? null : value));
      const found = wider.get(key);
      if (found) found.push(index); else wider.set(key, [index]);
    }
  });
  if (!wider.size) return list;
  const target = list.map((station, index) => {
    const candidates = wider.get(station.id);
    if (!candidates) return -1;
    if (parts[index]![LANGUAGE] !== null) return candidates[0]!;
    // Candidates that do not say their language either only give the guide id.
    const languages = new Set(candidates.map((candidate) => parts[candidate]![LANGUAGE]).filter((language) => language !== null));
    if (!languages.size) return candidates[0]!;
    return languages.size === 1 ? candidates.find((candidate) => parts[candidate]![LANGUAGE] !== null && parts[candidate]![GUIDE] !== null)
      ?? candidates.find((candidate) => parts[candidate]![LANGUAGE] !== null)! : -1;
  });
  // Each candidate says more than the copy that joins it: following them ends.
  const root = (index: number): number => target[index] === -1 ? index : root(target[index]!);
  const into = new Map<number, LiveStation>();
  for (let index = 0; index < list.length; index++) {
    const at = root(index);
    if (at === index) continue;
    const station = into.get(at);
    into.set(at, joined(station ?? list[at]!, list[index]!, !station));
  }
  return list.flatMap((station, index) => target[index] !== -1 ? [] : [into.get(index) ?? station]);
}

export function buildLiveCatalog(records: LiveRecord[], corrections: ChannelCorrections = {}): LiveStation[] {
  const index = createLiveCatalogIndex(corrections);
  index.add(records);
  return index.finish();
}

export function filterLiveCatalog(stations: LiveStation[], filters: LiveFilters): LiveStation[] {
  const intent = parseContentSearchIntent(filters.query ?? '');
  // Technical intent words are removed; the rest is matched token by token,
  // ignoring punctuation, accents and spaces in names such as "be.in".
  const terms = liveSearchKey(intent.text).split(' ').filter((term) => Boolean(term) &&
    (!(intent.language || intent.country || intent.theme) || !['en', 'in', 'the', 'les', 'des', 'du', 'de'].includes(term)));
  const theme = filters.theme ?? intent.theme;
  const country = filters.country ?? intent.country;
  const language = filters.language ?? intent.language;
  const quality = filters.quality ?? intent.quality;
  const result: LiveStation[] = [];
  for (const station of stations) {
    if (theme && station.theme !== theme || country && station.country !== country || filters.network && station.network !== filters.network) continue;
    if (filters.countries?.length && !filters.countries.includes(station.country ?? '')) continue;
    const variants = station.variants.filter((variant) =>
      (!filters.playlistId || variant.playlistId === filters.playlistId) &&
      (!filters.category || variant.categoryName === filters.category) &&
      (!language || variant.language === language) && (!quality || variant.quality === quality) &&
      (!filters.favorites || variant.isFavorite) && (!filters.recent || variant.lastWatchedAt !== null) &&
      terms.every((term) => variant.searchText.includes(term) || variant.searchText.replace(/\s/g, '').includes(term.replace(/\s/g, ''))));
    if (variants.length) result.push(variants.length === station.variants.length ? station : { ...station, variants });
  }
  return filters.recent ? result.sort((a, b) => (b.lastWatchedAt ?? '').localeCompare(a.lastWatchedAt ?? '')) : result;
}

export function liveFacets(stations: LiveStation[]): LiveFacets {
  const maps = Array.from({ length: 7 }, () => new Map<string, number>());
  const add = (index: number, values: Iterable<string | null>) => {
    for (const value of new Set(values)) if (value) maps[index]!.set(value, (maps[index]!.get(value) ?? 0) + 1);
  };
  for (const station of stations) {
    add(0, [station.theme]); add(1, [station.network]); add(2, [station.country]);
    add(3, station.variants.map((v) => v.language)); add(4, station.variants.map((v) => v.quality));
    add(5, station.variants.map((v) => v.playlistId)); add(6, station.variants.map((v) => v.categoryName));
  }
  const [themes, networks, countries, languages, qualities, sources, categories] = maps.map((map) => [...map].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)));
  return { themes: themes!, networks: networks!, countries: countries!, languages: languages!, qualities: qualities!, sources: sources!, categories: categories! };
}

/** Each facet relaxes only itself; every remaining condition must match the SAME stream. */
export function contextualLiveFacets(stations: LiveStation[], filters: LiveFilters): LiveFacets {
  const keys = { themes: 'theme', networks: 'network', countries: 'country', languages: 'language',
    qualities: 'quality', sources: 'playlistId', categories: 'category' } as const;
  const result = {} as LiveFacets;
  for (const section of Object.keys(keys) as (keyof typeof keys)[]) {
    const remaining = { ...filters, [keys[section]]: undefined };
    result[section] = liveFacets(filterLiveCatalog(stations, remaining))[section];
  }
  return result;
}

export type LivePlaybackHealth = Record<string, { at: number; success: boolean }>;
export function bestLiveVariant(station: LiveStation, preferredLanguages: string[] = [], mode: 'auto' | 'saver' | 'best' = 'best', health: LivePlaybackHealth = {}, now = Date.now()) {
  return [...station.variants].sort((a, b) => {
    const languageRank = (variant: LiveVariant) => {
      const index = preferredLanguages.indexOf(variant.language ?? '');
      return index < 0 ? preferredLanguages.length : index;
    };
    const qualityScore = (variant: LiveVariant) => {
      const rank = QUALITY_RANK[variant.quality!] ?? 0;
      // Provider-declared resolution is a hint, never a bitrate guarantee.
      return mode === 'saver' ? rank ? 5 - rank : 0 : mode === 'auto' ? rank === 3 ? 5 : rank === 2 ? 4 : rank : rank;
    };
    const reliability = (variant: LiveVariant) => {
      const status = health[variant.id];
      if (!status || status.at > now || now - status.at > (status.success ? 24 * 60 * 60_000 : 5 * 60_000)) return 0;
      return status.success ? 1 : -1;
    };
    return languageRank(a) - languageRank(b) || reliability(b) - reliability(a) || Number(b.isFavorite) - Number(a.isFavorite) ||
      qualityScore(b) - qualityScore(a) || a.id.localeCompare(b.id);
  })[0]!;
}
