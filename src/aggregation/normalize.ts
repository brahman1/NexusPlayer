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
  const folderLanguageKeys = Object.keys(config.languages).filter(k=>!config.languages[k]?.startsWith('sub:')&&config.languages[k]!=='multi');
  // Categories repeat across a batch: the folder language is computed once per category.
  const folderLanguages = new Map<string, string | undefined>();
  return records.map(raw => {
    const trace: NormalizedContent['trace'] = [];
    const metadata: Record<string, Metadata<unknown>> = {};
    let title = raw.name.slice(0, 2048).normalize('NFKC');
    const change = (rule: string, value: string) => { if (title !== value) { trace.push({ rule, before: title, after: value }); title = value; } };
    let kind: NormalizedContent['kind'] = raw.legacyKind === 'channel' ? 'live' : raw.legacyKind;
    const suppliedLanguage=text(raw.payload['tvg-language']??raw.payload.language??raw.language);
    let language: string | null = config.languages[suppliedLanguage.toUpperCase()]??(/^[a-z]{2,3}(?:-[a-z]{2})?$/i.test(suppliedLanguage)?suppliedLanguage.toLowerCase():null);
    if(language?.startsWith('sub:')||language==='multi')language=null;
    const suppliedCountry=text(raw.payload['tvg-country']??raw.payload.country??raw.country);
    let country: string | null = countryNames[suppliedCountry.toUpperCase()]??(/^[a-z]{2}$/i.test(suppliedCountry)?suppliedCountry.toUpperCase():null);
    const folderLocale=raw.category.match(/^\s*[#*|\s]*(?:\[([A-Z]{2})\]|([A-Z]{2})\s*[|:])/);
    if(folderLocale){const tag=folderLocale[1]??folderLocale[2]!;if(tag==='AR'&&!language){language='ar';metadata.language={value:'ar',origin:'folder',confidence:50,verified:false};}else if(tag!=='AR'&&!country){country=tag==='UK'?'GB':tag;metadata.country={value:country,origin:'folder',confidence:50,verified:false};}}
    if(!language){
      if(!folderLanguages.has(raw.category)){const folder=` ${raw.category.toUpperCase().replace(/[^\p{L}\p{N}]+/gu,' ')} `;folderLanguages.set(raw.category,folderLanguageKeys.find(k=>folder.includes(` ${k} `)));}
      const folderLanguage=folderLanguages.get(raw.category);if(folderLanguage){language=config.languages[folderLanguage]!;metadata.language={value:language,origin:'folder',confidence:50,verified:false};}}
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
    // Only a bounded, delimited prefix. Never remove arbitrary two-letter title words.
    const prefix = title.match(/^\s*(?:[#*|\s]+)?(?:\[([A-Z]{2})\]|([A-Z]{2})\s*[|:])\s*/);
    if (prefix) {
      const tag = prefix[1] ?? prefix[2]!;
      if (tag === 'AR') language ??= 'ar'; else country ??= tag === 'UK' ? 'GB' : tag;
      change('locale-prefix', title.slice(prefix[0].length));
    }
    change('decorations', title.replace(/^[#*|\s]+|[#*|\s]+$/g, '').replace(/_+/g, ' '));
    // Release-file punctuation is distinct from punctuation that belongs to a title.
    if (/\.(?:\d{4}|S\d+E\d+|MULTI|FRENCH|2160p|1080p|720p)(?:\.|$)/i.test(title)) change('release-separators', title.replace(/\.(?=\D)|(?<=\D)\./g, ' '));
    const ep = title.match(/\b(?:S(\d{1,3})\s*E(\d{1,5})(?:\s*(?:E|-E?)(\d{1,5}))?|(\d{1,3})x(\d{1,5})|(?:Season|Saison)\s+(\d{1,3})\s+(?:Episode|Épisode)\s+(\d{1,5}))\b/i);
    if (ep) {
      season ??= Number(ep[1] ?? ep[4] ?? ep[6]); episode ??= number(Number(ep[2] ?? ep[5] ?? ep[7]), 1, 99999);
      episodeEnd = ep[3] && episode !== null && Number(ep[3]) >= episode ? Number(ep[3]) : null;
      seriesTitle = title.slice(0, ep.index).trim().replace(/[.\s_-]+$/, '') || null;
      if(raw.legacyKind==='channel'&&!['live','movie','vod','film'].includes(sourceType)){kind='episode';metadata.kind={value:'episode',origin:'name',confidence:85,verified:false};}
      metadata.episode = { value: { season, episode, episodeEnd }, origin: 'name', confidence: 85, verified: false };
      if (kind === 'episode' && seriesTitle) change('episode-marker', seriesTitle);
    }
    // A year is removed only from a VOD release suffix with delimiters or a technical tail.
    const ym = title.match(/(?:\s|[.(\[])((?:18|19|20|21)\d{2})(?:[)\]]|(?=[.\s]*(?:MULTI|VF|VOSTFR|FRENCH|\d{3,4}p|HD|FHD|UHD|4K|HEVC|$)))/i);
    if (kind !== 'live' && ym && (ym.index ?? 0) > 0) {
      const hint = Number(ym[1]);
      if (year === null) { year = hint; metadata.year = { value: year, origin: 'name', confidence: 80, verified: false }; }
      if (year === hint) change('release-year', title.slice(0, ym.index) + ' ' + title.slice(ym.index! + ym[0].length));
      else trace.push({ rule: 'conflicting-year-kept', before: title, after: title });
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
          if (start > 0 && /[\s.([_-]/.test(end[start - 1]!)) {
            const tag = config.languages[suffix.toUpperCase()];
            if (tag) {
              if (!tag.startsWith('sub:') && tag !== 'multi') language ??= tag;
              metadata[tag.startsWith('sub:') ? 'subtitleHint' : tag === 'multi' ? 'multilingualHint' : 'language'] = { value: tag, origin: 'name', confidence: 65, verified: false };
            }
            if (/^(?:SD|HD|FHD|UHD|[48]K|\d{3,4}p)$/i.test(suffix)) quality ??= /2160|UHD|4K/i.test(suffix) ? '4k' : /1080|FHD/i.test(suffix) ? 'fhd' : /720|^HD$/i.test(suffix) ? 'hd' : /8K/i.test(suffix) ? '8k' : 'sd';
            change(`suffix:${suffix}`, title.slice(0, start).replace(/[\s.([_-]+$/, '').trim()); scanning = true; break;
          }
        }
      }
    }
    change('whitespace', title.replace(/\s+/g, ' ').trim());
    if(kind==='episode'&&seriesTitle)seriesTitle=title;
    if (!title) title = raw.name || 'Untitled';
    const genres: string[] = [];
    const adult = raw.payload.is_adult === true || raw.payload.is_adult === 1 || raw.payload.is_adult === '1';
    const edition = comparable(raw.payload.edition ? text(raw.payload.edition) : title); // +1/regional wording survives.
    const rawTmdb = raw.payload.tmdb_id ?? raw.payload['tmdb-id'] ?? raw.payload.tmdb;
    const tmdb = typeof rawTmdb === 'number' && Number.isSafeInteger(rawTmdb) ? String(rawTmdb) : text(rawTmdb);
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
      tmdbHint: /^\d{1,10}$/.test(tmdb) && Number(tmdb) > 0 ? tmdb : null, metadata, trace };
  });
}
