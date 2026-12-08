import type { ContentThemeId } from './contentTaxonomy';

// Deliberately small, reviewed seed. Unknown channels never get a guessed identity.
// No remote catalog, credential transmission or automatic fuzzy-name merging.
export const CHANNEL_DIRECTORY_VERSION = 5;
type Entry = { id: string; name: string; aliases: string[]; network: string; theme: ContentThemeId; country?:string };
// Reviewed national editions only; no language is inferred from a country.
const FRENCH = ['france-2', 'france-3', 'france-4', 'france-5', 'franceinfo', 'bfmtv', 'cstar', 'tf1-series-films', 'lequipe', '6ter', 'rmc-story',
  'rmc-decouverte', 'cherie-25', 'canal-plus', 'automoto', 'rmc-sport-1', 'rmc-sport-2', 'rmc-sport-3', 'rmc-sport-4',
  'c8', 'nrj-12', 'lcp', 'paris-premiere', 'canal-foot', 'teva', 'serie-club', 'planete-plus', 'ushuaia-tv', 'histoire-tv', 'comedie-plus',
  'polar-plus', 'novelas-tv', 'game-one', 'mcm', 'tiji', 'canal-j', 'piwi-plus', 'equidia', 'tv-breizh', 'rtl9', 'ab1', 'nrj-hits', 'm6-music',
  'infosport-plus', 'bfm-business', 'kto'];
const homeMarkets:Record<string,string>={...Object.fromEntries(FRENCH.map((id) => [id, 'FR'])),'bbc-one':'GB','bbc-news':'GB',tf1:'FR',tmc:'FR',tfx:'FR',lci:'FR',m6:'FR',w9:'FR',gulli:'FR',cnews:'FR','canal-sport':'FR','canal-cinema':'FR',ennahar:'DZ',echourouk:'DZ',entv:'DZ','canal-algerie':'DZ'};
const key = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f\u064B-\u065F\u0670]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/[^\p{L}\d+]/gu, '').toLowerCase();
const entries: Entry[] = [
  ...Array.from({ length: 12 }, (_, i) => ({ id: `bein-sports-${i + 1}`, name: `beIN Sports ${i + 1}`,
    aliases: [`bein sport ${i + 1}`, `بي ان سبورت ${i + 1}`], network: 'beIN Sports', theme: 'sports' as const })),
  // beIN Max: event channels of the French and MENA editions, told apart by their country and language.
  ...Array.from({ length: 10 }, (_, i) => ({ id: `bein-sports-max-${i + 1}`, name: `beIN Sports Max ${i + 1}`,
    aliases: [`bein sport max ${i + 1}`], network: 'beIN Sports', theme: 'sports' as const })),
  ...Array.from({ length: 4 }, (_, i) => ({ id: `rmc-sport-${i + 1}`, name: `RMC Sport ${i + 1}`,
    aliases: [], network: 'RMC', theme: 'sports' as const, country: 'FR' })),
  ...([
    ['bbc-one', 'BBC One', ['BBC ONE'], 'BBC', 'general'],
    ['bbc-news', 'BBC News', [], 'BBC', 'news'],
    ['national-geographic', 'National Geographic', ['Nat Geo'], 'National Geographic', 'documentary'],
    ['tf1', 'TF1', [], 'TF1', 'general'], ['tmc', 'TMC', [], 'TF1', 'general'],
    ['tfx', 'TFX', [], 'TF1', 'general'], ['lci', 'LCI', [], 'TF1', 'news'],
    ['m6', 'M6', [], 'M6', 'general'], ['w9', 'W9', [], 'M6', 'entertainment'],
    ['gulli', 'Gulli', [], 'M6', 'kids'], ['cnews', 'CNEWS', [], 'Canal+', 'news'],
    ['canal-sport', 'Canal+ Sport', [], 'Canal+', 'sports'],
    ['canal-cinema', 'Canal+ Cinéma', ['Canal+ Cinema'], 'Canal+', 'cinema'],
    ['ennahar', 'Ennahar TV', ['Ennahar', 'النهار'], 'Ennahar', 'news'],
    ['echourouk', 'Echourouk TV', ['Echourouk', 'الشروق'], 'Echourouk', 'general'],
    ['entv', 'Programme National', ['ENTV', 'الارضية'], 'EPTV', 'general'],
    ['canal-algerie', 'Canal Algérie', ['Canal Algerie'], 'EPTV', 'general'],
    // French national channels (TNT) under the names providers use, and their former names.
    ['france-2', 'France 2', [], 'France Télévisions', 'general'], ['france-3', 'France 3', [], 'France Télévisions', 'general'],
    ['france-4', 'France 4', [], 'France Télévisions', 'kids'], ['france-5', 'France 5', [], 'France Télévisions', 'documentary'],
    ['franceinfo', 'Franceinfo', ['France Info', 'Franceinfo TV'], 'France Télévisions', 'news'],
    ['bfmtv', 'BFM TV', ['BFMTV'], 'BFM', 'news'], ['cstar', 'CSTAR', ['C Star'], 'Canal+', 'music'],
    ['tf1-series-films', 'TF1 Séries Films', ['TF1 Series Films', 'HD1'], 'TF1', 'cinema'],
    ['lequipe', 'L’Équipe', ['La chaîne L’Équipe', 'L’Équipe TV', 'L’Équipe 21'], 'L’Équipe', 'sports'],
    ['6ter', '6ter', [], 'M6', 'entertainment'], ['rmc-story', 'RMC Story', ['Numéro 23'], 'RMC', 'entertainment'],
    ['rmc-decouverte', 'RMC Découverte', [], 'RMC', 'documentary'], ['cherie-25', 'Chérie 25', [], 'NRJ', 'entertainment'],
    ['canal-plus', 'Canal+', ['Canal Plus'], 'Canal+', 'general'],
    ['automoto', 'Automoto La Chaîne', ['Automoto', 'Automoto TV'], 'TF1', 'sports'],
    // Arte, the other TNT channels and the channels of the French packages: Arte, France 24 or Eurosport stay
    // apart by country and language (Arte in German is another edition).
    ['arte', 'Arte', [], 'Arte', 'documentary'], ['c8', 'C8', ['D8'], 'Canal+', 'entertainment'],
    ['nrj-12', 'NRJ 12', ['NRJ12'], 'NRJ', 'entertainment'], ['lcp', 'LCP', ['LCP Assemblée nationale', 'LCP AN', 'LCP Public Sénat'], 'LCP', 'news'],
    ['paris-premiere', 'Paris Première', [], 'M6', 'entertainment'], ['canal-foot', 'Canal+ Foot', [], 'Canal+', 'sports'],
    ['teva', 'Téva', [], 'M6', 'entertainment'], ['serie-club', 'Série Club', [], 'M6', 'entertainment'],
    ['planete-plus', 'Planète+', ['Planete Plus'], 'Canal+', 'documentary'], ['ushuaia-tv', 'Ushuaïa TV', [], 'TF1', 'documentary'],
    ['histoire-tv', 'Histoire TV', [], 'TF1', 'documentary'], ['comedie-plus', 'Comédie+', ['Comedie Plus'], 'Canal+', 'entertainment'],
    ['polar-plus', 'Polar+', ['Polar Plus'], 'Canal+', 'cinema'], ['novelas-tv', 'Novelas TV', [], 'Novelas', 'entertainment'],
    ['game-one', 'Game One', [], 'Paramount', 'entertainment'], ['mcm', 'MCM', [], 'M6', 'music'],
    ['tiji', 'Tiji', [], 'M6', 'kids'], ['canal-j', 'Canal J', [], 'M6', 'kids'], ['piwi-plus', 'Piwi+', ['Piwi Plus'], 'Canal+', 'kids'],
    ['equidia', 'Equidia', [], 'Equidia', 'sports'], ['tv-breizh', 'TV Breizh', [], 'TF1', 'entertainment'],
    ['rtl9', 'RTL9', ['RTL 9'], 'AB', 'entertainment'], ['ab1', 'AB1', ['AB 1'], 'AB', 'entertainment'],
    ['nrj-hits', 'NRJ Hits', [], 'NRJ', 'music'], ['m6-music', 'M6 Music', [], 'M6', 'music'],
    ['infosport-plus', 'Infosport+', ['Infosport Plus'], 'Canal+', 'sports'], ['bfm-business', 'BFM Business', [], 'BFM', 'news'],
    ['kto', 'KTO', [], 'KTO', 'religion'],
    ['france-24', 'France 24', [], 'France Médias Monde', 'news'], ['tv5monde', 'TV5Monde', ['TV5 Monde', 'TV5'], 'TV5Monde', 'general'],
    ['euronews', 'Euronews', [], 'Euronews', 'news'], ['mezzo', 'Mezzo', [], 'Mezzo', 'music'],
    ['eurosport-1', 'Eurosport 1', ['Eurosport'], 'Eurosport', 'sports'], ['eurosport-2', 'Eurosport 2', [], 'Eurosport', 'sports'],
  ] as [string, string, string[], string, ContentThemeId][]).map(([id, name, aliases, network, theme]) => ({ id, name, aliases, network, theme,country:homeMarkets[id] })),
];
const directory = new Map(entries.flatMap(entry => [entry.name, ...entry.aliases].map(alias => [key(alias), entry] as const)));
export function lookupChannel(name: string) { return directory.get(key(name)) ?? null; }
/** The directory by lookup key, for the Rust core's classification pass (`core/src/aggregate.rs`). */
export function channelDirectoryEntries() {
  return [...directory].map(([lookup, entry]) => [lookup, { id: entry.id, name: entry.name, theme: entry.theme, country: entry.country }] as const);
}

export type ChannelCorrection = { name?: string; theme?: ContentThemeId; language?: string | null; country?: string | null; separate?: boolean };
export type ChannelCorrections = Record<string, ChannelCorrection>;
export const correctionKey = (playlistId: string, id: string) => JSON.stringify([playlistId, id]);
