import { localize, pickLabel, type AppLanguage } from '../i18n';
const COUNTRY_NAMES: Record<string, string> = {
  AM: 'Arménie', AR: 'Argentine', BE: 'Belgique', BR: 'Brésil', CA: 'Canada', CH: 'Suisse', CN: 'Chine', DE: 'Allemagne', DZ: 'Algérie', EG: 'Égypte', ES: 'Espagne', FR: 'France', GB: 'Royaume-Uni', GR: 'Grèce', IN: 'Inde', IT: 'Italie', JP: 'Japon', KR: 'Corée du Sud', LB: 'Liban', LU: 'Luxembourg', MA: 'Maroc', MX: 'Mexique', NL: 'Pays-Bas', PL: 'Pologne', PT: 'Portugal', RO: 'Roumanie', RU: 'Russie', SA: 'Arabie saoudite', SN: 'Sénégal', TN: 'Tunisie', TR: 'Turquie', US: 'États-Unis',
};

const COUNTRY_NAMES_EN: Record<string, string> = {
  AM: 'Armenia', AR: 'Argentina', BE: 'Belgium', BR: 'Brazil', CA: 'Canada', CH: 'Switzerland', CN: 'China', DE: 'Germany', DZ: 'Algeria', EG: 'Egypt', ES: 'Spain', FR: 'France', GB: 'United Kingdom', GR: 'Greece', IN: 'India', IT: 'Italy', JP: 'Japan', KR: 'South Korea', LB: 'Lebanon', LU: 'Luxembourg', MA: 'Morocco', MX: 'Mexico', NL: 'Netherlands', PL: 'Poland', PT: 'Portugal', RO: 'Romania', RU: 'Russia', SA: 'Saudi Arabia', SN: 'Senegal', TN: 'Tunisia', TR: 'Turkey', US: 'United States',
};

const CATEGORY_NAMES_EN: Record<string, string> = {
  'Toutes': 'All', 'Autres': 'Other', 'Généralistes': 'General', 'Locales': 'Local', 'Nouveautés': 'New releases', 'International': 'International',
  'Information': 'News', 'Sport': 'Sports', 'Cinéma': 'Cinema', 'Jeunesse': 'Kids', 'Documentaires': 'Documentaries', 'Musique': 'Music', 'Divertissement': 'Entertainment', 'Religion': 'Religion',
  'Action': 'Action', 'Comédie': 'Comedy', 'Drame': 'Drama', 'Thriller': 'Thriller', 'Horreur': 'Horror', 'Science-fiction et fantastique': 'Science fiction & fantasy', 'Animation': 'Animation', 'Famille': 'Family', 'Romance': 'Romance', 'Policier': 'Crime', 'Historique': 'History', 'Séries': 'Series', 'Sans catégorie': 'Uncategorized',
};

const FRENCH_COUNTRY_TO_ENGLISH = new Map(Object.keys(COUNTRY_NAMES).map((code) => [COUNTRY_NAMES[code]!, COUNTRY_NAMES_EN[code] ?? COUNTRY_NAMES[code]!]));

const LANGUAGE_NAMES: Record<string, [string, string]> = {
  kab: ['Kabyle', 'Kabyle'], ber: ['Tamazight', 'Tamazight'], zgh: ['Tamazight', 'Tamazight'],
  ar: ['Arabe', 'Arabic'], de: ['Allemand', 'German'], el: ['Grec', 'Greek'], en: ['Anglais', 'English'], es: ['Espagnol', 'Spanish'], fr: ['Français', 'French'], hi: ['Hindi', 'Hindi'], hy: ['Arménien', 'Armenian'], it: ['Italien', 'Italian'], ja: ['Japonais', 'Japanese'], ko: ['Coréen', 'Korean'], nl: ['Néerlandais', 'Dutch'], pl: ['Polonais', 'Polish'], pt: ['Portugais', 'Portuguese'], ro: ['Roumain', 'Romanian'], ru: ['Russe', 'Russian'], tr: ['Turc', 'Turkish'], zh: ['Chinois', 'Chinese'],
  // Hermes on Android TV has no Intl.DisplayNames: without a name here a version reads « SV ».
  sv: ['Suédois', 'Swedish'], da: ['Danois', 'Danish'], no: ['Norvégien', 'Norwegian'], nb: ['Norvégien', 'Norwegian'], fi: ['Finnois', 'Finnish'],
  cs: ['Tchèque', 'Czech'], sk: ['Slovaque', 'Slovak'], hu: ['Hongrois', 'Hungarian'], bg: ['Bulgare', 'Bulgarian'], hr: ['Croate', 'Croatian'], sr: ['Serbe', 'Serbian'],
  sl: ['Slovène', 'Slovenian'], sq: ['Albanais', 'Albanian'], uk: ['Ukrainien', 'Ukrainian'], he: ['Hébreu', 'Hebrew'], fa: ['Persan', 'Persian'], ur: ['Ourdou', 'Urdu'],
  bn: ['Bengali', 'Bengali'], ta: ['Tamoul', 'Tamil'], te: ['Télougou', 'Telugu'], th: ['Thaï', 'Thai'], vi: ['Vietnamien', 'Vietnamese'], id: ['Indonésien', 'Indonesian'],
  ms: ['Malais', 'Malay'], tl: ['Tagalog', 'Tagalog'], ku: ['Kurde', 'Kurdish'], ca: ['Catalan', 'Catalan'], eu: ['Basque', 'Basque'], ga: ['Irlandais', 'Irish'],
};

export function localizedCountryName(code: string, language: AppLanguage) {
  const french = COUNTRY_NAMES[code];
  const english = COUNTRY_NAMES_EN[code];
  const known = language === 'fr' ? french : english && localize(language, french ?? english, english);
  return known ?? internationalLabel(code, language, 'region');
}

export function localizedLanguageName(code: string, language: AppLanguage) {
  const names = LANGUAGE_NAMES[code];
  return names ? pickLabel(language, names) : internationalLabel(code, language, 'language');
}

const displayNames = new Map<string, Intl.DisplayNames>();
function internationalLabel(code: string, language: AppLanguage, type: 'region' | 'language') {
  try {
    const key = `${language}:${type}`;
    let formatter = displayNames.get(key);
    if (!formatter) { formatter = new Intl.DisplayNames([language], { type }); displayNames.set(key, formatter); }
    return formatter.of(code) ?? code.toUpperCase();
  } catch { return code.toUpperCase(); }
}

export function countryCodeFromCategoryLabel(label: string) {
  const part = label.split(' · ').at(-1) ?? label;
  const localized = Object.keys(COUNTRY_NAMES).find((code) => COUNTRY_NAMES[code] === part || COUNTRY_NAMES_EN[code] === part);
  return localized ?? countryCodeInText(label);
}

export function applyCategoryLabelOverride(label: string, overrides: Record<string, string>) {
  const separator = label.indexOf(' · ');
  const theme = separator < 0 ? label : label.slice(0, separator);
  const suffix = separator < 0 ? '' : label.slice(separator);
  return `${overrides[theme] ?? theme}${suffix}`;
}

export function localizeCategoryDisplayName(label: string, language: AppLanguage) {
  if (language === 'fr') return label;
  return label.split(' · ').map((part) => {
    const english = CATEGORY_NAMES_EN[part] ?? FRENCH_COUNTRY_TO_ENGLISH.get(part);
    return english ? localize(language, part, english) : part;
  }).join(' · ');
}

export function localizePresentationName(label: string, language: AppLanguage) {
  if (language === 'fr') return label;
  if (label === 'Chaîne sans nom') return localize(language, label, 'Unnamed channel');
  if (label === 'Titre sans nom') return localize(language, label, 'Untitled');
  const episode = /^Épisode\s+(\d+)$/i.exec(label)?.[1];
  return episode ? localize(language, `Épisode ${episode}`, `Episode ${episode}`) : label;
}

const COUNTRY_ALIASES: Record<string, string> = {
  ALGERIAN: 'DZ', ALGERIENNE: 'DZ', ALGERIENNES: 'DZ', ALGERIENS: 'DZ', ALGERIEN: 'DZ', ALG: 'DZ', الجزائر: 'DZ', جزائرية: 'DZ', جزائريه: 'DZ',
  ALGERIA: 'DZ', ALGERIE: 'DZ', ARM: 'AM', ARMENIA: 'AM', ARMENIE: 'AM', BRAZIL: 'BR', BRESIL: 'BR', CANADA: 'CA', CHINA: 'CN', CHINE: 'CN', EGYPT: 'EG', EGYPTE: 'EG', FRANCE: 'FR', GERMANY: 'DE', ALLEMAGNE: 'DE', GREECE: 'GR', GRECE: 'GR', INDIA: 'IN', INDE: 'IN', ITALY: 'IT', ITALIE: 'IT', JAPAN: 'JP', JAPON: 'JP', KOREA: 'KR', MAROC: 'MA', MEXICO: 'MX', MEXIQUE: 'MX', NETHERLANDS: 'NL', PAYS_BAS: 'NL', POLAND: 'PL', POLOGNE: 'PL', PORTUGAL: 'PT', ROMANIA: 'RO', ROUMANIE: 'RO', RUSSIA: 'RU', RUSSIE: 'RU', SPAIN: 'ES', ESPAGNE: 'ES', SWITZERLAND: 'CH', SUISSE: 'CH', TUNISIA: 'TN', TUNISIE: 'TN', TURKEY: 'TR', TURKIYE: 'TR', TURQUIE: 'TR', UK: 'GB', UNITED_KINGDOM: 'GB', ROYAUME_UNI: 'GB', USA: 'US', UNITED_STATES: 'US', ETATS_UNIS: 'US',
  AMERICAN: 'US', ARMENIAN: 'AM', BRITISH: 'GB', FRENCH: 'FR', TURKISH: 'TR',
  BELGIQUE: 'BE', BELGIUM: 'BE', BELGE: 'BE', BELGES: 'BE', BELGIAN: 'BE', MOROCCO: 'MA', MOROCCAN: 'MA', MAROCAIN: 'MA', MAROCAINE: 'MA', MAROCAINES: 'MA', MAROCAINS: 'MA', المغرب: 'MA',
  TUNISIAN: 'TN', TUNISIEN: 'TN', TUNISIENNE: 'TN', TUNISIENNES: 'TN', TUNISIENS: 'TN', تونس: 'TN', QUEBEC: 'CA', LIBAN: 'LB', LEBANON: 'LB', LEBANESE: 'LB', LIBANAIS: 'LB', LIBANAISE: 'LB', لبنان: 'LB',
  LUXEMBOURG: 'LU', SENEGAL: 'SN', SENEGALAIS: 'SN',
};

const LANGUAGE_ALIASES: Record<string, string> = {
  KAB: 'kab', KABYLE: 'kab', BER: 'ber', BERBER: 'ber', TAMAZIGHT: 'ber', ZGH: 'zgh',
  AR: 'ar', ARABIC: 'ar', ARABE: 'ar', DE: 'de', DEUTSCH: 'de', GERMAN: 'de', EL: 'el', GREEK: 'el', EN: 'en', ENG: 'en', ENGLISH: 'en', ES: 'es', ESPANOL: 'es', SPANISH: 'es', FR: 'fr', FRA: 'fr', FRENCH: 'fr', FRANCAIS: 'fr', HI: 'hi', HY: 'hy', ARMENIAN: 'hy', ARMENIEN: 'hy', IT: 'it', ITALIAN: 'it', JA: 'ja', JAPANESE: 'ja', KO: 'ko', KOREAN: 'ko', NL: 'nl', PL: 'pl', PT: 'pt', PORTUGUESE: 'pt', RO: 'ro', RU: 'ru', RUSSIAN: 'ru', TR: 'tr', TURKCE: 'tr', TURKISH: 'tr', ZH: 'zh', CHINESE: 'zh',
};

const TECHNICAL_PREFIXES = new Set(['4K', 'BACKUP', 'FHD', 'H265', 'HD', 'HEVC', 'IPTV', 'LIVE', 'MULTI', 'NEW', 'RAW', 'SD', 'TV', 'UHD', 'VF', 'VIP', 'VOD', 'VOSTFR']);
const MEDIA_PREFIXES = new Set(['CINEMA', 'FILM', 'FILMS', 'MOVIE', 'MOVIES', 'SERIE', 'SERIES']);
const CATEGORY_ALIASES: Record<string, string> = { ALL: 'Toutes', AUTRES: 'Autres', GENERAL: 'Généralistes', LOCAL: 'Locales', NEW: 'Nouveautés', NOUVEAUTES: 'Nouveautés', OTHER: 'Autres', WORLD: 'International' };

export type CategoryKind = 'live' | 'movie' | 'series';
export type ChannelPresentationMetadata = { country: string | null; language: string | null; quality: '4k' | 'fhd' | 'hd' | 'sd' | null; confidence: number };

const LIVE_CATEGORY_RULES: [RegExp, string, number][] = [
  [/(?:^|\W)(?:NEWS|INFO|INFORMATION|ACTUALIT|HABER|NOTICIAS|NACHRICHT|NOVOST|НОВОСТ|أخبار)(?:\W|$)/i, 'Information', 20],
  [/(?:^|\W)(?:SPORT|SPORTS|SPOR|DEPORTES|FUSSBALL|FOOTBALL)(?:\W|$)/i, 'Sport', 30],
  [/(?:^|\W)(?:MOVIE|MOVIES|FILM|FILMS|CINEMA|VOD|KINO)(?:\W|$)/i, 'Cinéma', 40],
  [/(?:^|\W)(?:KIDS|CHILDREN|JEUNESSE|ENFANT|COCUK|CARTOON)(?:\W|$)/i, 'Jeunesse', 50],
  [/(?:^|\W)(?:DOCUMENTARY|DOCUMENTARIES|DOCUMENTAIRE|BELGESEL|DOKU)(?:\W|$)/i, 'Documentaires', 60],
  [/(?:^|\W)(?:MUSIC|MUSIQUE|MUZIK|RADIO)(?:\W|$)/i, 'Musique', 70],
  [/(?:^|\W)(?:ENTERTAINMENT|DIVERTISSEMENT|EGLENCE|GENERAL|GENERALISTE)(?:\W|$)/i, 'Divertissement', 75],
  [/(?:^|\W)(?:RELIGION|RELIGIOUS|ISLAM|CHRISTIAN|CHURCH)(?:\W|$)/i, 'Religion', 80],
  [/(?:^|\W)(?:LOCAL|REGIONAL|REGIONALES?)(?:\W|$)/i, 'Locales', 85],
  [/(?:^|\W)(?:WORLD|INTERNATIONAL|INTL)(?:\W|$)/i, 'International', 90],
];

const MEDIA_CATEGORY_RULES: [RegExp, string, number][] = [
  [/(?:^|\W)(?:ACTION|AKSIYON)(?:\W|$)/i, 'Action', 20], [/(?:^|\W)(?:COMEDY|COMEDIE|KOMEDI|COMEDIA)(?:\W|$)/i, 'Comédie', 30], [/(?:^|\W)(?:DRAMA|DRAME|DRAM)(?:\W|$)/i, 'Drame', 40], [/(?:^|\W)(?:THRILLER|SUSPENSE|GERILIM)(?:\W|$)/i, 'Thriller', 50], [/(?:^|\W)(?:HORROR|HORREUR|KORKU|TERROR)(?:\W|$)/i, 'Horreur', 60],
  [/(?:^|\W)(?:SCI[ -]?FI|SCIENCE[ -]?FICTION|BILIM[ -]?KURGU|FANTASY|FANTASTIQUE)(?:\W|$)/i, 'Science-fiction et fantastique', 70], [/(?:^|\W)(?:ANIMATION|ANIME|CARTOON)(?:\W|$)/i, 'Animation', 80], [/(?:^|\W)(?:FAMILY|FAMILLE|AILE)(?:\W|$)/i, 'Famille', 90], [/(?:^|\W)(?:ROMANCE|ROMANTIC|ROMANTIQUE)(?:\W|$)/i, 'Romance', 100], [/(?:^|\W)(?:CRIME|POLICIER|POLISIYE|DETECTIVE)(?:\W|$)/i, 'Policier', 110], [/(?:^|\W)(?:DOCUMENTARY|DOCUMENTAIRE|BELGESEL)(?:\W|$)/i, 'Documentaires', 120], [/(?:^|\W)(?:HISTORY|HISTORIQUE|TARIH)(?:\W|$)/i, 'Historique', 130],
];

const isAscii = (value: string) => /^[\x00-\x7f]*$/.test(value);

/** A quality in superscript letters glued to the name (`1ᴴᴰ`): a word of its own once NFKC makes it `HD`. */
const SUPERSCRIPT_RUN = /([^\sᴬ-ᵪᶛ-ᶿ])([ᴬ-ᵪᶛ-ᶿ])/g;
export const withSuperscriptWords = (raw: string) => raw.replace(SUPERSCRIPT_RUN, '$1 $2').normalize('NFKC');

function baseCleanup(raw: string) {
  return (isAscii(raw) ? raw : withSuperscriptWords(raw)).replace(/&amp;/gi, '&').replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, '').replace(/_/g, ' ').replace(/\s*[|]{2,}\s*/g, ' · ').replace(/\s+/g, ' ').trim();
}

function normalizedToken(value: string) {
  if (isAscii(value)) return value.toUpperCase().replace(/[^A-Z\d]+/g, '_').replace(/^_+|_+$/g, '');
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toUpperCase().replace(/[^\p{L}\d]+/gu, '_').replace(/^_+|_+$/g, '');
}

function countryCodeFromToken(value: string) {
  const token = normalizedToken(value);
  return COUNTRY_NAMES[token] ? token : COUNTRY_ALIASES[token] ?? null;
}

function countryCodeInText(value: string) {
  return countryCodeInComparable(normalizedToken(value));
}

function countryCodeInComparable(comparable: string) {
  const alias = comparable.match(COUNTRY_ALIAS_PATTERN)?.[1];
  if (alias) return COUNTRY_ALIASES[alias]!;
  // AR in provider folders normally means Arabic. Argentina needs an explicit
  // country value or its full name, rather than this ambiguous language tag.
  return comparable.match(COUNTRY_CODE_PATTERN)?.[1] ?? null;
}

const SORTED_COUNTRY_ALIASES = Object.entries(COUNTRY_ALIASES).sort(([left], [right]) => right.length - left.length);
const COUNTRY_ALIAS_PATTERN = new RegExp(`(?:^|_)(${SORTED_COUNTRY_ALIASES.map(([alias]) => alias).join('|')})(?=_|$)`, 'u');
const COUNTRY_CODE_PATTERN = new RegExp(`(?:^|_)(${Object.keys(COUNTRY_NAMES).filter((code) => code !== 'AR').join('|')})(?=_|$)`);

function flagCountryCode(value: string) {
  const match = value.match(/^[\u{1F1E6}-\u{1F1FF}]{2}/u)?.[0];
  if (!match) return null;
  const letters = [...match].map((letter) => String.fromCharCode((letter.codePointAt(0) ?? 0) - 0x1F1E6 + 65)).join('');
  return COUNTRY_NAMES[letters] ? letters : null;
}

function peelPrefixes(raw: string) {
  let value = baseCleanup(raw).replace(/^[\s|•·★☆►▶◆◇■□▪▫\-–—»]+/, '');
  let countryCode = flagCountryCode(value);
  let country = countryCode ? COUNTRY_NAMES[countryCode] : null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    value = value.replace(/^[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, '');
    const match = value.match(/^(?:\[([^\]]{1,24})\]|\(([^)]{1,24})\)|([\p{L}\d ]{2,24}))\s*(?:[|:;•·\-–—/»]+\s*)/u);
    if (!match) break;
    const token = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    const upper = normalizedToken(token);
    const detectedCode = upper === 'AR' ? null : countryCodeFromToken(token);
    if (detectedCode) { countryCode ??= detectedCode; country ??= COUNTRY_NAMES[detectedCode]; }
    else if (!TECHNICAL_PREFIXES.has(upper) && !MEDIA_PREFIXES.has(upper) && !LANGUAGE_ALIASES[upper]) break;
    value = value.slice(match[0].length);
  }
  return { country, countryCode, value: value.replace(/^[\s|•·\-–—»]+|[\s|•·\-–—«]+$/g, '').replace(/\s+/g, ' ').trim() };
}

function titleCaseIfShouting(value: string) {
  const ascii = isAscii(value);
  const letters = value.replace(ascii ? /[^a-z]/gi : /[^\p{L}]/gu, '');
  if (letters.length < 4 || value !== value.toUpperCase()) return value;
  return value.toLowerCase().replace(ascii ? /(^|[\s'/-])[a-z]/g : /(^|[\s'’/-])\p{L}/gu, (letter) => letter.toUpperCase());
}

function removeTrailingTechnicalTokens(value: string) {
  let cleaned = value;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const next = cleaned.replace(/\s*(?:[|·\-–—]\s*)?(?:\[(?:4K|FHD|FULL ?HD|HD|HEVC|H265|MULTI|UHD|VF|VOSTFR)\]|\((?:4K|FHD|FULL ?HD|HD|HEVC|H265|MULTI|UHD|VF|VOSTFR)\)|(?:4K|FHD|FULL ?HD|HD|HEVC|H265|MULTI|UHD|VF|VOSTFR))\s*$/i, '').trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  return cleaned;
}

export function channelDisplayName(raw: string) {
  let value = peelPrefixes(raw.replace(/[#★☆►▶◆◇■□▪▫]+/g, ' ')).value;
  if (!isAscii(value)) value = value.replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, ' ')
    .replace(/[\u{1F150}-\u{1F169}\u{1F170}-\u{1F189}]/gu, (letter) => String.fromCharCode(65 + letter.codePointAt(0)! - (letter.codePointAt(0)! < 0x1F170 ? 0x1F150 : 0x1F170)))
    .replace(/\p{So}/gu, ' ');
  value = value.replace(/[#★☆►▶◆◇■□▪▫]+/g, ' ').replace(/[._|:;•·]+/g, ' ')
    .replace(/\b(?:FULL\s*HD|H\s*265|H\s*264)\b/gi, (token) => token.replace(/\s/g, ''));
  value = value.replace(/[\[\]{}()]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = value.split(' ');
  const decoration = (word: string) => /^(?:4K|8K|UHD|FHD|FULLHD|HD|SD|2160P|1080P|720P|480P|H26[45]|HEVC|AVC|VIP|IPTV|BACKUP|BACK-UP|MULTI|RAW|25FPS|30FPS|50FPS|60FPS|FR|FRA|FRENCH|EN|ENG|ENGLISH|AR|ARA|ARABIC|ARABE|DE|GER|ES|ESP|IT|TR|DZ|ALG|UK|US|USA|BE|CH|MA|TN|VOSTFR|VF)$/i.test(word)
    || Boolean(COUNTRY_NAMES[word.toUpperCase()]);
  let brand: string | undefined;
  while (words.length > 1 && decoration(words[0]!)) brand = words.shift();
  while (words.length > 1 && decoration(words.at(-1)!)) words.pop();
  // `BE: BE 1 4K`: a number alone is no name, the word before it was the brand.
  if (brand && words.every((word) => /^[\d+]+$/.test(word))) words.unshift(brand);
  value = words.join(' ').replace(/^[\s\-–—/»+]+|[\s\-–—/«]+$/g, '').replace(/\s*\+\s*/g, '+').replace(/\+(?=\p{L})/gu, '+ ').trim();
  value = titleCaseIfShouting(value)
    .replace(/\bbe\s*in\s*sports?\s*/gi, 'beIN Sports ')
    .replace(/\bbe\s*in\s*(?=\d)/gi, 'beIN Sports ')
    .replace(/\brmc\s*sports?\s*/gi, 'RMC Sport ')
    .replace(/\bcanal\s*\+/gi, 'Canal+')
    .replace(/\b(?:Tf\s*1)\b/gi, 'TF1').replace(/\bM\s*6\b/gi, 'M6')
    .replace(/\bBbc\b/gi, 'BBC').replace(/\bCnn\b/gi, 'CNN').replace(/\bTv\b/gi, 'TV')
    .replace(/\bBfm\s*Tv\b/gi, 'BFM TV').replace(/\bCnews\b/gi, 'CNEWS')
    .replace(/\bTv\s*5\s*Monde\b/gi, 'TV5MONDE')
    .replace(/\b(sports?|premium|max|extra)\s*(\d+)/gi, '$1 $2')
    .replace(/\s+/g, ' ').trim();
  return value && /[\p{L}\d]/u.test(value) ? value : 'Chaîne sans nom';
}

function trimMediaDecorations(value: string) {
  let cleaned = value;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const match = cleaned.match(/^(?:\[([^\]]{1,16})\]|\(([^)]{1,16})\)|([\p{L}\d]{2,16}))(?:\s*[|:;•·\-–—/»]+\s*|\s+)/u);
    if (!match) break;
    const token = (match[1] ?? match[2] ?? match[3] ?? '').trim().toUpperCase();
    if (!TECHNICAL_PREFIXES.has(token) && !MEDIA_PREFIXES.has(token) && !countryCodeFromToken(token)) break;
    cleaned = cleaned.slice(match[0].length);
  }
  return removeTrailingTechnicalTokens(cleaned.replace(/\.(?:avi|m2ts|m4v|mkv|mov|mp4|ts|wmv)$/i, '')).replace(/^[\s|•·\-–—»]+|[\s|•·\-–—«]+$/g, '').replace(/\s+/g, ' ').trim();
}

export function mediaDisplayName(raw: string) { return titleCaseIfShouting(trimMediaDecorations(peelPrefixes(raw).value)) || 'Titre sans nom'; }
export function episodeDisplayName(raw: string, season?: number, episode?: number) {
  const cleaned = mediaDisplayName(raw);
  if ((episode ?? -1) < 0) return cleaned || 'Épisode non numéroté';
  if (/^(?:episode|ep|e)\s*0*\d+$/i.test(cleaned) && episode !== undefined) return `Épisode ${episode}`;
  if (cleaned === 'Titre sans nom' && episode !== undefined) return `Épisode ${episode}`;
  return cleaned || `S${season ?? 0} E${episode ?? 0}`;
}

export function naturalSortKey(value: string) { return (isAscii(value) ? value : value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).toLowerCase().replace(/\d+/g, (digits) => digits.padStart(12, '0')); }

function categoryPresentation(raw: string, kind: CategoryKind) {
  const cleaned = baseCleanup(raw);
  if (!cleaned || /^(?:N\/?A|NONE|NULL|UNDEFINED|NO CATEGORY|UNCATEGORIZED)$/i.test(cleaned)) return { countryCode: null, label: 'Sans catégorie', rank: 990 };
  const prefix = peelPrefixes(cleaned);
  const countryCode = prefix.countryCode ?? countryCodeInText(cleaned);
  const country = countryCode ? COUNTRY_NAMES[countryCode] : prefix.country;
  const { value } = prefix;
  const matched = (kind === 'live' ? LIVE_CATEGORY_RULES : MEDIA_CATEGORY_RULES).find(([pattern]) => pattern.test(value));
  const generic = kind === 'movie' && /(?:^|\W)(?:MOVIE|MOVIES|FILM|FILMS|VOD)(?:\W|$)/i.test(value) ? 'Cinéma' : kind === 'series' && /(?:^|\W)(?:SERIE|SERIES|TV SHOWS?)(?:\W|$)/i.test(value) ? 'Séries' : null;
  const alias = CATEGORY_ALIASES[normalizedToken(value)];
  const label = matched?.[1] ?? generic ?? alias ?? titleCaseIfShouting(value) ?? country ?? 'Sans catégorie';
  return { countryCode, label: country && label !== country ? `${label} · ${country}` : label, rank: matched?.[2] ?? (generic ? 10 : /sans categorie|autres|other/i.test(label) ? 990 : 900) };
}

export function categoryDisplayName(raw: string, kind: CategoryKind = 'live') { return categoryPresentation(raw, kind).label; }
/** The region of the device's locale (`FR` in `fr-FR`), null when it names none. */
export function viewerRegion() { return Intl.DateTimeFormat().resolvedOptions().locale.match(/[-_]([A-Z]{2})(?:[-_]|$)/i)?.[1]?.toUpperCase() ?? null; }
/** The country the device is set to, when it is one channels are sorted by; null otherwise. */
export function deviceCountry() { const region = viewerRegion(); return region && COUNTRY_NAMES[region] ? region : null; }
export function categorySortKey(raw: string, kind: CategoryKind = 'live', preferredRegion = viewerRegion()) {
  const item = categoryPresentation(raw, kind);
  const regionRank = item.countryCode === preferredRegion ? 0 : item.countryCode ? 2 : 1;
  return `${String(item.rank).padStart(3, '0')}:${regionRank}:${naturalSortKey(item.label)}`;
}

function normalizeLanguage(value?: string | null) {
  if (!value) return null;
  const token = normalizedToken(value).split('_')[0]!;
  return LANGUAGE_ALIASES[token] ?? (/^[A-Z]{2,3}$/.test(token) ? token.toLowerCase() : null);
}
function normalizeCountry(value?: string | null) { return value ? countryCodeFromToken(value) ?? (/^[a-z]{2}$/i.test(value.trim()) ? value.trim().toUpperCase() : null) : null; }
function inferredScriptLanguage(value: string) {
  if (/[\u0530-\u058F]/u.test(value)) return 'hy'; if (/[\u0600-\u06FF]/u.test(value)) return 'ar'; if (/[\u0370-\u03FF]/u.test(value)) return 'el'; if (/[\u3040-\u30FF]/u.test(value)) return 'ja'; if (/[\uAC00-\uD7AF]/u.test(value)) return 'ko'; if (/[\u4E00-\u9FFF]/u.test(value)) return 'zh'; if (/[\u0400-\u04FF]/u.test(value)) return 'ru'; return null;
}

export function channelLanguageTag(value: string) {
  return languageTagInComparable(normalizedToken(value));
}

function languageTagInComparable(value: string) {
  const words = value.split('_');
  for (let index = words.length - 1; index >= 0; index--) {
    const language = LANGUAGE_ALIASES[words[index]!];
    if (language) return language;
  }
  return null;
}

/**
 * The main language of a country written as a group or name prefix (`SE| `, `UK: `, `|BR| `). Only
 * countries with one main TV language: Belgium, Switzerland, Canada's French groups, India or the
 * Maghreb (Arabic and French) say nothing by their code alone.
 */
const PREFIX_LANGUAGES: Record<string, string> = {
  US: 'en', UK: 'en', GB: 'en', CA: 'en', AU: 'en', NZ: 'en', IE: 'en', SE: 'sv', DK: 'da', NO: 'no', FI: 'fi', IS: 'is',
  BR: 'pt', PT: 'pt', DE: 'de', AT: 'de', AL: 'sq', KS: 'sq', XK: 'sq', HR: 'hr', BG: 'bg', MK: 'mk', RS: 'sr', SR: 'sr',
  BA: 'bs', BH: 'bs', SI: 'sl', LA: 'es', LAT: 'es', MX: 'es', CO: 'es', CL: 'es', PE: 'es', VE: 'es', ES: 'es', IT: 'it',
  FR: 'fr', NL: 'nl', PL: 'pl', TR: 'tr', GR: 'el', RO: 'ro', HU: 'hu', CZ: 'cs', SK: 'sk', RU: 'ru', UA: 'uk', IL: 'he',
  IR: 'fa', KU: 'ku', KUR: 'ku', PK: 'ur', SA: 'ar', AE: 'ar', QA: 'ar', KW: 'ar', IQ: 'ar', JO: 'ar', SY: 'ar', EG: 'ar',
  OM: 'ar', YE: 'ar', AR: 'ar', ARA: 'ar',
};
/** Prefixes of provider shelves and bouquets, never a language: skipped to read the next one (`VIP| FR| `). */
export const NOT_LANGUAGE_PREFIXES = new Set(['VIP', 'TV', 'NEXT', 'GOLD', 'RK', 'VO', 'MEO', 'JOYN', 'SAT', 'TUBI', 'PPV', 'TOP', 'NEW', 'LIVE', 'HD', 'FHD', 'UHD', 'SD', '4K', '8K', 'HEVC', 'RAW', 'IPTV', 'PRIME', 'PLUS', 'MAX', 'ASIA', 'EXYU', 'WORLD', 'INT']);
const PREFIX_TOKEN = /^[\s|★☆*#[(]*([A-Za-z\d]{2,5})\s*[|:\])\-–]+\s*/;

/** The language a group or name gives by its leading country or language code, if any. */
export function prefixLanguage(label: string): string | null {
  let rest = label;
  for (let attempt = 0; attempt < 3; attempt++) {
    const match = rest.match(PREFIX_TOKEN);
    if (!match) return null;
    const token = match[1]!.toUpperCase();
    if (!NOT_LANGUAGE_PREFIXES.has(token)) return PREFIX_LANGUAGES[token] ?? null;
    rest = rest.slice(match[0].length);
  }
  return null;
}

export function inferChannelMetadata(name: string, category: string, explicitLanguage?: string | null, explicitCountry?: string | null): ChannelPresentationMetadata {
  // Reuse the two normalized strings for country, language and quality. On a
  // large import this avoids normalizing each provider label several times.
  const nameToken = normalizedToken(name);
  const categoryToken = normalizedToken(category);
  const explicitCountryCode = normalizeCountry(explicitCountry);
  const categoryCountry = flagCountryCode(baseCleanup(category)) ?? countryCodeInComparable(categoryToken);
  const nameCountry = flagCountryCode(baseCleanup(name)) ?? countryCodeInComparable(nameToken);
  const algerianChannel = /(?:^|\W)(?:ENTV|CANAL\s*ALGERIE|ALGERIE\s*[1-9]|ECHOUROUK|ENNAHAR|EL\s*HEDD?AF|EL\s*BILAD|SAMIRA|EL\s*FADJR|BERBERE\s*TV)(?:\W|$)|(?:الشروق|النهار|الهداف|سميرة|الأرضية|الارضية)/iu.test(name) ? 'DZ' : null;
  const country = explicitCountryCode ?? nameCountry ?? algerianChannel ?? categoryCountry;
  const explicitLanguageCode = normalizeLanguage(explicitLanguage);
  const language = explicitLanguageCode ?? languageTagInComparable(nameToken) ?? languageTagInComparable(categoryToken) ?? inferredScriptLanguage(`${name} ${category}`);
  const comparable = `${nameToken}_${categoryToken}`;
  const quality = /(?:^|_)4K(?:_|$)|(?:^|_)UHD(?:_|$)/.test(comparable) ? '4k' : /(?:^|_)FHD(?:_|$)|1080P?/.test(comparable) ? 'fhd' : /(?:^|_)HD(?:_|$)|720P?/.test(comparable) ? 'hd' : /(?:^|_)SD(?:_|$)/.test(comparable) ? 'sd' : null;
  const explicitSignals = Number(Boolean(explicitCountryCode)) + Number(Boolean(explicitLanguageCode));
  const confidence = explicitSignals === 2 ? 1 : explicitSignals === 1 ? 0.9 : categoryCountry || nameCountry ? 0.75 : language ? 0.55 : 0;
  return { country, language, quality, confidence };
}
