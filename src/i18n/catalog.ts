/**
 * A language catalog keyed by the English text. A text built with values is found through its template:
 * `Saving 44,920 channels…` matches `Saving {0} channels…`, and the values go back in the translation.
 */
export type Catalog = Record<string, string>;
type Template = { pattern: RegExp; translation: string; fixed: number };
export type CompiledCatalog = { exact: Map<string, string>; templates: Template[]; found: Map<string, string | null> };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Texts seen at run time, kept to answer the next render at once (labels repeat; built texts vary a little).
const FOUND_KEPT = 4000;

export function compileCatalog(catalog: Catalog): CompiledCatalog {
  const exact = new Map<string, string>();
  const templates: Template[] = [];
  for (const [english, translation] of Object.entries(catalog)) {
    if (!/\{\d+\}/.test(english)) { exact.set(english, translation); continue; }
    const order: number[] = [];
    let fixed = 0;
    const source = english.split(/(\{\d+\})/).map((part) => {
      const slot = /^\{(\d+)\}$/.exec(part);
      if (!slot) { fixed += part.length; return escape(part); }
      order.push(Number(slot[1]));
      return '([\\s\\S]*?)';
    }).join('');
    // Groups in the order the values appear in the English text.
    const ordered = translation.replace(/\{(\d+)\}/g, (_, index: string) => `{#${order.indexOf(Number(index))}}`);
    templates.push({ pattern: new RegExp(`^${source}$`), translation: ordered, fixed });
  }
  // The most specific template first: `{0} channels ready · adding movies…` before `{0} channels{1}`.
  templates.sort((left, right) => right.fixed - left.fixed);
  return { exact, templates, found: new Map() };
}

/** The translation of an English text, or null when the catalog has none. */
export function lookup(compiled: CompiledCatalog, english: string): string | null {
  const direct = compiled.exact.get(english);
  if (direct !== undefined) return direct;
  const known = compiled.found.get(english);
  if (known !== undefined) return known;
  let result: string | null = null;
  for (const { pattern, translation } of compiled.templates) {
    const match = pattern.exec(english);
    if (!match) continue;
    result = translation.replace(/\{#(\d+)\}/g, (_, index: string) => match[Number(index) + 1] ?? '');
    break;
  }
  if (compiled.found.size >= FOUND_KEPT) compiled.found.clear();
  compiled.found.set(english, result);
  return result;
}
