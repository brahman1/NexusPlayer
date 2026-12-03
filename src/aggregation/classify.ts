import type { AggregationConfig, NormalizedContent, RawContent } from './models';

/** Classification axes stay separate from the title and from source/quality/locale. */
export function classifyBatch(raws: RawContent[], contents: NormalizedContent[], config: AggregationConfig): NormalizedContent[] {
  'worklet';
  const key = (v: string) => v.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
  const rules = config.categories.map(c => ({ ...c, terms: c.terms.map(key) }));
  // Genres and folders repeat across a batch: each distinct (text, axis) is matched once.
  const explicitCache = new Map<string, typeof rules>(), folderCache = new Map<string, typeof rules>();
  return contents.map((content, index) => {
    const raw = raws[index]!;
    const genreText = raw.genre ?? '', live = content.kind === 'live', folderKey = `${live ? 1 : 0}${raw.category}`;
    let explicitGenres = explicitCache.get(genreText);
    if (!explicitGenres) {
      const supplied = ` ${key(genreText)} `;
      explicitGenres = rules.filter(c => c.axis === 'genre' && c.terms.some(t => supplied.includes(` ${t} `)));
      explicitCache.set(genreText, explicitGenres);
    }
    let folderGenres = folderCache.get(folderKey);
    if (!folderGenres) {
      const folder = ` ${key(raw.category)} `;
      folderGenres = rules.filter(c => (live ? c.axis !== 'genre' || c.id === 'documentary' : c.axis === 'genre') && c.terms.some(t => folder.includes(` ${t} `)));
      folderCache.set(folderKey, folderGenres);
    }
    const genres = [...new Set([...explicitGenres, ...folderGenres].map(c => c.id))];
    const adult = content.adult || /(?:^|[\s|:/_-])(?:XXX|ADULTS?|ADULTES?|18\+)(?:$|[\s|:/_-])/i.test(raw.category);
    return { ...content, adult, genres: genres.length ? genres : ['other'], metadata: { ...content.metadata,
      categories: { value: genres, origin: explicitGenres.length ? 'provider' : 'folder', confidence: explicitGenres.length ? 90 : 60, verified: false } } };
  });
}
