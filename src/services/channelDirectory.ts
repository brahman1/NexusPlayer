import type { ContentThemeId } from './contentTaxonomy';

// Deliberately small, reviewed seed. Unknown channels never get a guessed identity.
// No remote catalog, credential transmission or automatic fuzzy-name merging.
export const CHANNEL_DIRECTORY_VERSION = 3;
type Entry = { id: string; name: string; aliases: string[]; network: string; theme: ContentThemeId; country?:string };
// Reviewed national editions only; no language is inferred from a country.
const homeMarkets:Record<string,string>={'bbc-one':'GB','bbc-news':'GB',tf1:'FR',tmc:'FR',tfx:'FR',lci:'FR',m6:'FR',w9:'FR',gulli:'FR',cnews:'FR','canal-sport':'FR','canal-cinema':'FR',ennahar:'DZ',echourouk:'DZ',entv:'DZ','canal-algerie':'DZ'};
const key = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f\u064B-\u065F\u0670]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/[^\p{L}\d+]/gu, '').toLowerCase();
const entries: Entry[] = [
  ...Array.from({ length: 12 }, (_, i) => ({ id: `bein-sports-${i + 1}`, name: `beIN Sports ${i + 1}`,
    aliases: [`bein sport ${i + 1}`, `بي ان سبورت ${i + 1}`], network: 'beIN Sports', theme: 'sports' as const })),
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
  ] as [string, string, string[], string, ContentThemeId][]).map(([id, name, aliases, network, theme]) => ({ id, name, aliases, network, theme,country:homeMarkets[id] })),
];
const directory = new Map(entries.flatMap(entry => [entry.name, ...entry.aliases].map(alias => [key(alias), entry] as const)));
export function lookupChannel(name: string) { return directory.get(key(name)) ?? null; }

export type ChannelCorrection = { name?: string; theme?: ContentThemeId; language?: string | null; country?: string | null; separate?: boolean };
export type ChannelCorrections = Record<string, ChannelCorrection>;
export const correctionKey = (playlistId: string, id: string) => JSON.stringify([playlistId, id]);
