import type { AggregationConfig, Metadata, NormalizedContent, RawContent } from './models';

// Provider payload fields read by normalizeBatch: the worker only receives these (smaller copies).
export const NORMALIZE_PAYLOAD_FIELDS = ['tvg-language', 'language', 'tvg-country', 'country', 'stream_type', 'tvg-type', 'type', 'is_adult',
  'edition', 'tmdb_id', 'tmdb-id', 'tmdb', 'original_title', 'original_name', 'plot', 'director', 'cast', 'production_countries', 'duration', 'rating', 'releaseDate'] as const;

/** Self-contained worklet: no native modules, clocks, HTTP, global mutable state or UI work. */
export function normalizeBatch(records: RawContent[], config: AggregationConfig): NormalizedContent[] {
  'worklet';
  const comparable = (v: string) => v.normalize('NFKD').replace(/[\u0300-\u036f\u064B-\u065F\u0670]/g, '').replace(/[أإآ]/g, 'ا').toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, ' ').trim().replace(/\s+/g, ' ');
  const number = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;
  const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';
  const suffixes = [...config.suffixes, ...Object.keys(config.languages)].sort((a, b) => b.length - a.length);
  const upperSuffixes = suffixes.map(suffix => suffix.toUpperCase());
  const countryNames:Record<string,string>={FRANCE:'FR',ALGERIA:'DZ',ALGERIE:'DZ',MOROCCO:'MA',MAROC:'MA',TUNISIA:'TN',TUNISIE:'TN',TURKEY:'TR',TURQUIE:'TR',USA:'US',UK:'GB','UNITED STATES':'US','UNITED KINGDOM':'GB',GERMANY:'DE',ALLEMAGNE:'DE',SPAIN:'ES',ESPAGNE:'ES',ITALY:'IT',ITALIE:'IT'};
  const folderLanguageMap: Record<string, string> = { ...config.folderLanguages };
  for (const k of Object.keys(config.languages)) if (!config.languages[k]!.startsWith('sub:') && config.languages[k] !== 'multi') folderLanguageMap[k] = config.languages[k]!;
  const folderLanguageKeys = Object.keys(folderLanguageMap);
  // Short or ambiguous tags (NF, A+, MAX, SKY) are only trusted as name prefixes, not as folder words.
  const folderPlatformKeys = Object.keys(config.platforms).filter(k => k.length >= 4 && k !== 'STAN' && k !== 'CANAL');
  const countries = new Set(config.countries.split(' '));
  const labels = new Set(config.labels);
  const qualityOf = (tag: string) => /^(?:SD|HD|FHD|UHD|[48]K|\d{3,4}P)$/i.test(tag) ? /2160|3840|UHD|4K/i.test(tag) ? '4k' : /1080|FHD/i.test(tag) ? 'fhd' : /720|^HD$/i.test(tag) ? 'hd' : /8K/i.test(tag) ? '8k' : 'sd' : null;
  const rangeOf = (tag: string) => tag === 'DV' || tag === 'DOVI' ? 'dv' : /^HDR(?:10\+?)?$/.test(tag) ? 'hdr' : null;
  // Categories repeat across a batch: folder language and platform are computed once per category.
  const folderLanguages = new Map<string, string | undefined>();
  const folderPlatforms = new Map<string, string | undefined>();
  return records.map(raw => {
    const trace: NormalizedContent['trace'] = [];
    const metadata: Record<string, Metadata<unknown>> = {};
    let title = raw.name.slice(0, 2048).normalize('NFKC');
    const change = (rule: string, value: string) => { if (title !== value) { trace.push({ rule }); title = value; } };
    let kind: NormalizedContent['kind'] = raw.legacyKind === 'channel' ? 'live' : raw.legacyKind;
    const suppliedLanguage=text(raw.payload['tvg-language']??raw.payload.language??raw.language);
    let language: string | null = config.languages[suppliedLanguage.toUpperCase()]??(/^[a-z]{2,3}(?:-[a-z]{2})?$/i.test(suppliedLanguage)?suppliedLanguage.toLowerCase():null);
    if(language?.startsWith('sub:')||language==='multi')language=null;
    const suppliedCountry=text(raw.payload['tvg-country']??raw.payload.country??raw.country);
    let country: string | null = countryNames[suppliedCountry.toUpperCase()]??(/^[a-z]{2}$/i.test(suppliedCountry)?suppliedCountry.toUpperCase():null);
    // Folder-derived values give way to the item's own name prefix (VOD folders often mix dubs).
    let languageFromFolder = false, countryFromFolder = false;
    let year = number(raw.year, 1800, 2199);
    let season = number(raw.season, 0, 999), episode = number(raw.episode, 1, 99999), episodeEnd: number | null = null;
    let seriesTitle: string | null = null;
    let quality: string | null = null;
    const sourceType = text(raw.payload.stream_type || raw.payload['tvg-type'] || raw.payload.type).toLowerCase();
    if (raw.legacyKind === 'channel' && ['movie', 'vod', 'film'].includes(sourceType)) kind = 'movie';
    if (raw.legacyKind === 'channel' && sourceType === 'series') kind = 'series';
    if (raw.legacyKind === 'channel' && sourceType === 'episode') kind = 'episode';
    if (raw.legacyKind === 'channel' && !sourceType && /(?:^|[|:/\s])(?:MOVIES|FILMS|VOD)(?:$|[|:/\s])/i.test(raw.category)) kind = /\.(?:mp4|mkv|avi|mov|m4v|webm)(?:[?#]|$)/i.test(raw.url??'') || /\b(?:19|20)\d{2}\b/.test(raw.name) ? 'movie' : 'unresolved';
    if (raw.legacyKind === 'channel' && /\/(?:movie|vod)\//i.test(raw.url?.split(/[?#]/)[0] ?? '')) kind = 'movie';
    if (raw.legacyKind === 'channel' && sourceType === 'live') kind = 'live';
    if (kind !== 'live') metadata.kind = { value: kind, origin: sourceType ? 'provider' : 'folder', confidence: sourceType ? 90 : 70, verified: false };
    const live = kind === 'live';
    /**
     * A two-letter tag is an audio language for VOD (`FR - `: French dub) and a country for live
     * channels (`FR| TF1`). Legacy `XX|`, `XX:` and `[XX]` forms keep their historical country.
     */
    const locale = (code: string, legacy: boolean, folder: boolean) => {
      const tagLanguage = code === 'AR' ? 'ar' : live ? (countries.has(code) || code === 'UK' ? undefined : config.prefixLanguages[code]) : config.prefixLanguages[code];
      const tagCountry = code === 'AR' ? undefined : code === 'UK' ? 'GB' : countries.has(code) && (live || legacy || !config.prefixLanguages[code]) ? code : undefined;
      if (!tagLanguage && !tagCountry) return false;
      if (tagLanguage && (!language || (languageFromFolder && !folder))) {
        language = tagLanguage; languageFromFolder = folder;
        metadata.language = { value: tagLanguage, origin: folder ? 'folder' : 'name', confidence: folder ? 50 : 75, verified: false };
      }
      if (tagCountry && (!country || (countryFromFolder && !folder))) {
        country = tagCountry; countryFromFolder = folder;
        metadata.country = { value: tagCountry, origin: folder ? 'folder' : 'name', confidence: folder ? 50 : 65, verified: false };
      }
      return true;
    };
    const folderLocale=raw.category.match(/^\s*[#*|\s]*(?:\[([A-Z]{2})\]|([A-Z]{2})\s*[|:]|([A-Z]{2})\s+-\s)/);
    if(folderLocale){const tag=folderLocale[1]??folderLocale[2]??folderLocale[3]!;locale(tag,!folderLocale[3],true);}
    if(!language){
      if(!folderLanguages.has(raw.category)){const folder=` ${raw.category.toUpperCase().replace(/[^\p{L}\p{N}]+/gu,' ')} `;folderLanguages.set(raw.category,folderLanguageKeys.find(k=>folder.includes(` ${k} `)));}
      const folderLanguage=folderLanguages.get(raw.category);if(folderLanguage){language=folderLanguageMap[folderLanguage]!;languageFromFolder=true;metadata.language={value:language,origin:'folder',confidence:50,verified:false};}}
    if(!folderPlatforms.has(raw.category)){const folder=` ${raw.category.toUpperCase().replace(/[^\p{L}\p{N}+]+/gu,' ')} `;const key=folderPlatformKeys.find(k=>folder.includes(` ${k} `));folderPlatforms.set(raw.category,key?config.platforms[key]:undefined);}
    let platform: string | null = folderPlatforms.get(raw.category) ?? null;
    if (platform) metadata.platform = { value: platform, origin: 'folder', confidence: 50, verified: false };
    const tags: string[] = [];
    // Group header rows (`##### SPORTS #####`) and empty event slots stay visible to rules as flags.
    if (/^\s*([#*=~_•●◉★☆-])\1{2,}/u.test(title) && /([#*=~_•●◉★☆-])\1{2,}\s*$/u.test(title)) metadata.separator = { value: true, origin: 'name', confidence: 70, verified: false };
    if (/\bNO (?:EVENTS?|STREAMING)\b|\bOFF AIR\b/i.test(title)) metadata.placeholder = { value: true, origin: 'name', confidence: 80, verified: false };
    // Only a bounded, delimited prefix made of known tags. Never remove arbitrary title words:
    // `CSI: Miami` keeps its prefix, `EN - `, `4K-DE-DV - ` or `AT&T: ` do not.
    // The dash may be glued to a rank or a number in the title (`EN-TOP -129.Batman.Begins.2005`, `RU -13 ...`).
    const prefix = title.match(/^\s*[#*|\s]*(?:\[([^\]\s]{2,12})\]|([A-Z0-9][A-Z0-9&+/]{0,6}(?:-[A-Z0-9&+/]{1,6}){0,3})(?:\s*[|:]|\s+[-–](?=\s|\p{Lu}|\d+[\s.]+\S)))\s*/u);
    if (prefix && title.slice(prefix[0].length).trim()) {
      const dashed = !prefix[1] && !/[|:]\s*$/.test(prefix[0]);
      const parts = (prefix[1] ?? prefix[2]!).split('-');
      // The ` - ` form is only a prefix for VOD: live names such as `M6 - Boutique` keep it.
      const known = (!dashed || !live) && parts.every(part => qualityOf(part) || rangeOf(part) || config.platforms[part] || labels.has(part)
        || /^[A-Z]{2}$/.test(part) || config.prefixLanguages[part] || (dashed && /^[A-Z]{2,3}$/.test(part)));
      if (known) {
        let localized = false;
        for (const part of parts) {
          const q = qualityOf(part), range = rangeOf(part);
          if (q) quality ??= q;
          else if (range) metadata.dynamicRange = { value: range, origin: 'name', confidence: 75, verified: false };
          else if (config.platforms[part]) { platform = config.platforms[part]!; metadata.platform = { value: platform, origin: 'name', confidence: 75, verified: false }; }
          else if (!labels.has(part) && locale(part, !dashed, false)) localized = true;
          else tags.push(part);
        }
        change(localized ? 'locale-prefix' : 'provider-prefix', title.slice(prefix[0].length));
        // Ranked lists: `EN-TOP - 111. Heat`, `EN-TOP -129.Batman.Begins.2005`. Without its dot the number is the
        // title's own (`TOP - 21 Bridges`), and so is one followed by a spaced title (`TOP - 12.12: The Day`).
        if (tags.includes('TOP')) change('ranking', title.replace(/^\d{1,3}\.(?:\s+(?=\S)|(?=\S+$))/, ''));
      }
    }
    if (tags.length) metadata.labels = { value: tags, origin: 'name', confidence: 70, verified: false };
    change('decorations', title.replace(/^[#*|\s◉●○★☆✪•]+|[#*|\s◉●○★☆✪•]+$/gu, '').replace(/_+/g, ' '));
    // Release-file punctuation is distinct from punctuation that belongs to a title.
    const releaseFile = /\.(?:\d{4}|S\d+E\d+|MULTI|FRENCH|2160p|1080p|720p)(?:\.|$)/i.test(title);
    if (releaseFile) change('release-separators', title.replace(/\.(?=\D)|(?<=\D)\./g, ' '));
    const ep = title.match(/\b(?:S(\d{1,3})\s*E(\d{1,5})(?:\s*(?:E|-E?)(\d{1,5}))?|(\d{1,3})x(\d{1,5})|(?:Season|Saison)\s+(\d{1,3})\s+(?:Episode|Épisode)\s+(\d{1,5}))\b/i);
    if (ep) {
      season ??= Number(ep[1] ?? ep[4] ?? ep[6]); episode ??= number(Number(ep[2] ?? ep[5] ?? ep[7]), 1, 99999);
      episodeEnd = ep[3] && episode !== null && Number(ep[3]) >= episode ? Number(ep[3]) : null;
      seriesTitle = title.slice(0, ep.index).trim().replace(/[.\s_-]+$/, '') || null;
      if(raw.legacyKind==='channel'&&!['live','movie','vod','film'].includes(sourceType)){kind='episode';metadata.kind={value:'episode',origin:'name',confidence:85,verified:false};}
      metadata.episode = { value: { season, episode, episodeEnd }, origin: 'name', confidence: 85, verified: false };
      if (kind === 'episode' && seriesTitle) change('episode-marker', seriesTitle);
    }
    // Origin country tags: `Strangers From Hell (KR)`, `MobLand (2025) (GB)`.
    const origin = kind !== 'live' ? title.match(/\s*\(([A-Z]{2})\)\s*$/) : null;
    if (origin && (origin.index ?? 0) > 0 && (countries.has(origin[1]!) || origin[1] === 'UK')) {
      const code = origin[1] === 'UK' ? 'GB' : origin[1]!;
      if (!country || countryFromFolder) { country = code; countryFromFolder = false; metadata.country = { value: code, origin: 'name', confidence: 60, verified: false }; }
      change('origin-country', title.slice(0, origin.index));
    }
    // A year is removed only from a VOD release suffix with delimiters or a technical tail.
    const ym = title.match(/(?:\s|[.(\[])((?:18|19|20|21)\d{2})(?:[)\]]|(?=[.\s]*(?:MULTI|VF|VOSTFR|FRENCH|\d{3,4}p|HD|FHD|UHD|4K|HEVC|$)))/i);
    // A year still to come is part of the title (`Death Race 2050`, `Blade Runner 2049`), not its release.
    if (kind !== 'live' && ym && (ym.index ?? 0) > 0 && Number(ym[1]) <= config.latestReleaseYear) {
      const hint = Number(ym[1]);
      if (year === null) { year = hint; metadata.year = { value: year, origin: 'name', confidence: 80, verified: false }; }
      if (year === hint) change('release-year', title.slice(0, ym.index) + ' ' + title.slice(ym.index! + ym[0].length));
      else trace.push({ rule: 'conflicting-year-kept' });
    }
    let scanning = true;
    while (scanning) {
      scanning = false;
      // The title only changes right before `break`, so its cleaned end is computed once per pass.
      const end = title.toUpperCase().replace(/[\s\])#|]+$/g, '');
      for (let s = 0; s < suffixes.length; s++) {
        const suffix = suffixes[s]!;
        if (title.length <= suffix.length) continue; // '4K', 'MULTI' etc. can themselves be legitimate titles.
        if (end.endsWith(upperSuffixes[s]!)) {
          const start = end.length - suffix.length;
          if (start > 0 && /[\s.([_/-]/.test(end[start - 1]!)) {
            const tag = config.languages[suffix.toUpperCase()];
            if (tag) {
              if (!tag.startsWith('sub:') && tag !== 'multi') language ??= tag;
              metadata[tag.startsWith('sub:') ? 'subtitleHint' : tag === 'multi' ? 'multilingualHint' : 'language'] = { value: tag, origin: 'name', confidence: 65, verified: false };
            }
            if (/^(?:SD|HD|FHD|UHD|[48]K|\d{3,4}p)$/i.test(suffix)) quality ??= /2160|UHD|4K/i.test(suffix) ? '4k' : /1080|FHD/i.test(suffix) ? 'fhd' : /720|^HD$/i.test(suffix) ? 'hd' : /8K/i.test(suffix) ? '8k' : 'sd';
            change(`suffix:${suffix}`, title.slice(0, start).replace(/[\s.([_/-]+$/, '').trim()); scanning = true; break;
          }
        }
      }
    }
    if (!live && !releaseFile && title.includes('.')) {
      // Words joined by dots (`Hans.Rosenfeldt.Skulden.Man.Bar`, `Amar.Singh Chamkila`), once the year is gone. Not
      // initials (`S.O.S.`, `L.A. Confidential`), a site or a file (`PK.COM.CN`, `Bruh.mp4`), nor two words alone,
      // often written so on purpose (`Ra.One`, `After.Life`).
      const web = (word: string) => /^(?:com|net|org|info|tv|fr|be|de|uk|ua|ru|pl|es|it|io|co|cn|app|mp4|mkv|avi)$/i.test(word);
      const parts = title.trim().split('.').filter(Boolean);
      // The year removed above leaves spaces at the end.
      if (!/\s/.test(title.trim())) {
        if (parts.length >= 3 && parts.filter(part => /\p{L}{2}/u.test(part)).length >= 2 && !parts.some(web)) change('dotted-words', parts.join(' '));
      } else change('dotted-words', title.replace(/(?<=\p{L}{2})\.(?=(\p{L}[\p{L}\p{N}]+))/gu, (dot, next: string) => web(next) ? dot : ' '));
    }
    // `Avatar 5 - 2027` without its year; a dash glued to a word stays (`GAMERA -Rebirth-`).
    change('dangling-separator', title.replace(/(?:\s+[-–—]+|\s*[|:]+)\s*$/, ''));
    change('whitespace', title.replace(/\s+/g, ' ').trim());
    if(kind==='episode'&&seriesTitle)seriesTitle=title;
    if (!title) title = raw.name || 'Untitled';
    const genres: string[] = [];
    const adult = raw.payload.is_adult === true || raw.payload.is_adult === 1 || raw.payload.is_adult === '1';
    const edition = comparable(raw.payload.edition ? text(raw.payload.edition) : title); // +1/regional wording survives.
    const rawTmdb = raw.payload.tmdb_id ?? raw.payload['tmdb-id'] ?? raw.payload.tmdb;
    const tmdb = typeof rawTmdb === 'number' && Number.isSafeInteger(rawTmdb) ? String(rawTmdb) : text(rawTmdb).replace(/-$/, '');
    const providerRef = /^\d{1,10}$/.test(tmdb) && Number(tmdb) > 0 ? String(Number(tmdb)) : null;
    metadata.title = { value: title, origin: 'name', confidence: 80, verified: false };
    if (raw.year != null) metadata.year = { value: raw.year, origin: 'provider', confidence: 90, verified: false };
    if (language) metadata.language ??= { value: language, origin: raw.language ? 'provider' : 'name', confidence: 65, verified: false };
    if (country) metadata.country ??= { value: country, origin: suppliedCountry ? 'provider' : 'name', confidence: 65, verified: false };
    for (const field of ['original_title', 'original_name', 'plot', 'director', 'cast', 'production_countries', 'duration', 'rating', 'releaseDate']) {
      const value = raw.payload[field];
      if (value !== undefined && value !== null) metadata[field] = { value, origin: 'provider', confidence: 85, verified: false };
    }
    return { kind, title, key: comparable(title), original: raw.name, year, season, episode, episodeEnd,
      seriesTitle, language, country, quality, edition, genres, adult,
      tmdbHint: providerRef, metadata, trace };
  });
}
