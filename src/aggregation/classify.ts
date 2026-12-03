import type { AggregationConfig, NormalizedContent, RawContent } from './models';

/** Classification axes stay separate from the title and from source/quality/locale. */
export function classifyBatch(raws: RawContent[], contents: NormalizedContent[], config: AggregationConfig): NormalizedContent[] {
  'worklet';
  const key = (v: string) => v.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
  const rules = config.categories.map((c, index) => ({ ...c, index, terms: c.terms.map(key), brands: (c.brands ?? []).map(key) }));
  const platformIds = new Set(config.categories.filter(c => c.axis === 'platform').map(c => c.id));
  // Provider genres and VOD folders: genres, plus the few themes that also describe a film (kids,
  // sports...). Brands are not used there: a `DISNEY+` folder holds more than children's films.
  const vodRules = rules.filter(c => c.axis === 'genre' || c.vod);
  // Live channels: themes, plus documentary (a channel family of its own).
  const liveRules = rules.filter(c => c.axis === 'theme' || c.id === 'documentary');
  type Found = { terms: typeof rules; brands: typeof rules };
  // Word index: a text is matched with one lookup per word sequence (up to 3 words), not per term.
  const termIndex = new Map<string, number[]>(), brandIndex = new Map<string, number[]>();
  let longest = 1;
  rules.forEach((rule, i) => {
    for (const [list, index] of [[rule.terms, termIndex], [rule.brands, brandIndex]] as const) for (const term of list) {
      if (!term) continue;
      longest = Math.max(longest, term.split(' ').length);
      const ids = index.get(term); if (ids) { if (!ids.includes(i)) ids.push(i); } else index.set(term, [i]);
    }
  });
  const match = (text: string, pool: typeof rules): Found => {
    const words = key(text).split(' '), terms = new Set<number>(), brands = new Set<number>();
    for (let i = 0; i < words.length; i++) for (let n = 1; n <= longest && i + n <= words.length; n++) {
      const phrase = n === 1 ? words[i]! : words.slice(i, i + n).join(' ');
      for (const id of termIndex.get(phrase) ?? []) terms.add(id);
      for (const id of brandIndex.get(phrase) ?? []) brands.add(id);
    }
    // Same categories and order as testing every rule of the pool in configuration order.
    return { terms: pool.filter(c => terms.has(c.index)), brands: pool === vodRules ? [] : pool.filter(c => brands.has(c.index)) };
  };
  // Genres, folders and names repeat across a batch: each distinct text is matched once per pool.
  const explicitCache = new Map<string, Found>(), folderCache = new Map<string, Found>(), nameCache = new Map<string, Found>();
  const cached = (cache: Map<string, Found>, cacheKey: string, text: string, pool: typeof rules) => {
    let found = cache.get(cacheKey);
    if (!found) { found = match(text, pool); cache.set(cacheKey, found); }
    return found;
  };
  return contents.map((content, index) => {
    const raw = raws[index]!;
    const live = content.kind === 'live';
    const explicitGenres = cached(explicitCache, raw.genre ?? '', raw.genre ?? '', vodRules).terms;
    const folder = cached(folderCache, `${live ? 1 : 0}${raw.category}`, raw.category, live ? liveRules : vodRules);
    // Live: generic words beat brands (`FOX SPORTS`, `France 3` in a `Local` folder), and the
    // channel name beats its folder (`ESPN` in a `US| AT&T` bouquet).
    const name = live ? cached(nameCache, content.title, content.title, liveRules) : { terms: [], brands: [] };
    const nameGenres = name.terms.length ? name.terms : folder.terms.length ? [] : name.brands;
    const placed = nameGenres.length ? nameGenres : folder.terms.length ? folder.terms : folder.brands;
    const topical = [...new Set([...explicitGenres, ...placed].map(c => c.id))];
    const platform = content.metadata.platform?.value;
    const collections = !live && typeof platform === 'string' && platformIds.has(`platform:${platform}`) ? [`platform:${platform}`] : [];
    const genres = [...topical.length ? topical : ['other'], ...collections];
    const adult = content.adult || /(?:^|[\s|:/_-])(?:XXX|ADULTS?|ADULTES?|18\+)(?:$|[\s|:/_-])/i.test(raw.category);
    return { ...content, adult, genres, metadata: { ...content.metadata,
      categories: { value: topical, origin: explicitGenres.length ? 'provider' : nameGenres.length ? 'name' : 'folder', confidence: explicitGenres.length ? 90 : nameGenres.length ? 70 : 60, verified: false } } };
  });
}
