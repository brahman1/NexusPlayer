import type { ContentThemeId } from './contentTaxonomy';

// Deliberately small, reviewed seed. Unknown channels never get a guessed identity.
// No remote catalog, credential transmission or automatic fuzzy-name merging.
export const CHANNEL_DIRECTORY_VERSION = 4;
type Entry = { id: string; name: string; aliases: string[]; network: string; theme: ContentThemeId; country?:string };
// Reviewed national editions only; no language is inferred from a country.
const FRENCH = ['france-2', 'france-3', 'france-4', 'france-5', 'franceinfo', 'bfmtv', 'cstar', 'tf1-series-films', 'lequipe', '6ter', 'rmc-story',
  'rmc-decouverte', 'cherie-25', 'canal-plus', 'automoto', 'rmc-sport-1', 'rmc-sport-2', 'rmc-sport-3', 'rmc-sport-4'];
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
  ] as [string, string, string[], string, ContentThemeId][]).map(([id, name, aliases, network, theme]) => ({ id, name, aliases, network, theme,country:homeMarkets[id] })),
];
const directory = new Map(entries.flatMap(entry => [entry.name, ...entry.aliases].map(alias => [key(alias), entry] as const)));
export function lookupChannel(name: string) { return directory.get(key(name)) ?? null; }

export type ChannelCorrection = { name?: string; theme?: ContentThemeId; language?: string | null; country?: string | null; separate?: boolean };
export type ChannelCorrections = Record<string, ChannelCorrection>;
export const correctionKey = (playlistId: string, id: string) => JSON.stringify([playlistId, id]);
