import { isAppLanguage, localize } from '../i18n';
import { aggregationRules } from '../aggregation/rules';

const key = (value: string) => value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Every word the catalog knows for a genre or theme, in any language (`krimi`, `abenteuer`, `drame`), and
// its own labels: the vocabulary the catalog cards already use.
let vocabulary: Map<string, { id: string; fr: string; en: string }> | null = null;
function known() {
  if (!vocabulary) {
    vocabulary = new Map();
    for (const category of aggregationRules.categories) {
      if (category.axis === 'platform' || category.axis === 'system' || category.id === 'other') continue;
      for (const term of [category.fr, category.en, ...category.terms]) if (!vocabulary.has(key(term))) vocabulary.set(key(term), category);
    }
  }
  return vocabulary;
}

/**
 * The genres a provider wrote (`Adventure, Krimi, Drame, Drama`), in the app language and once each
 * (« Aventure, Policier, Drame »). A word the catalog does not know is kept as written.
 */
export function localizedGenres(raw: string | null | undefined, language: string, limit = 3) {
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const part of raw?.split(/[,/|]/) ?? []) {
    const text = part.trim();
    if (!text) continue;
    const category = known().get(key(text));
    const label = category ? isAppLanguage(language) ? localize(language, category.fr, category.en) : category.en : text;
    const id = category?.id ?? key(text);
    if (seen.has(id)) continue;
    seen.add(id);
    labels.push(label);
    if (labels.length >= limit) break;
  }
  return labels;
}
