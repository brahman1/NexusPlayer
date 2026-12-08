import { storeXtreamLiveSource, storeXtreamSection } from '../repositories/XtreamImportRepository';
import type { XtreamCredentials } from '../types/domain';
import { fetchXtreamSection, type XtreamSection, type XtreamSectionCatalog } from './xtreamClient';

/** The source row the Live step creates. */
export type XtreamSource = { name: string; endpoint: string; fingerprint: string };
/** A section downloaded and read: `count` entries; `save` writes it in one transaction and returns the entries kept. */
export type DownloadedXtreamSection = { count: number; save(source?: XtreamSource): Promise<number> };

/** iOS, the web and the tests: the list is parsed in JavaScript, then written by `XtreamImportRepository`. */
export async function downloadXtreamSectionInJs(playlistId: string, endpoint: string, credentials: XtreamCredentials, section: XtreamSection): Promise<DownloadedXtreamSection> {
  const data = await fetchXtreamSection(endpoint, credentials, section);
  return {
    count: data.items.length,
    save: (source) => {
      if (section === 'live') {
        if (!source) throw new Error('The Live step creates the source.');
        return storeXtreamLiveSource(playlistId, source.name, source.endpoint, source.fingerprint, data as XtreamSectionCatalog<'live'>);
      }
      return storeXtreamSection(playlistId, section, data as XtreamSectionCatalog<typeof section>);
    },
  };
}
