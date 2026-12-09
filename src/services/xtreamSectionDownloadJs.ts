import { storeXtreamLiveSource, storeXtreamSection } from '../repositories/XtreamImportRepository';
import { listedXtreamSeries, syncXtreamCatalog } from '../repositories/XtreamSyncRepository';
import type { XtreamCredentials } from '../types/domain';
import type { SubscriptionStatus } from './subscriptionStatus';
import { fetchXtreamCatalog, fetchXtreamSection, type XtreamEpisode, type XtreamSection, type XtreamSectionCatalog } from './xtreamClient';
import type { XtreamSyncReport } from './xtreamSync';

/** The source row the Live step creates. */
export type XtreamSource = { name: string; endpoint: string; fingerprint: string };
/** A section downloaded and read: `count` entries; `save` writes it in one transaction and returns the entries kept. */
export type DownloadedXtreamSection = { count: number; save(source?: XtreamSource): Promise<number> };

/**
 * A whole catalog downloaded for a refresh. `listedSeries` (id → date in the list) picks the series whose
 * episodes are read again; `save` compares with the stored catalog and writes what changed, with those
 * episodes, in one transaction. `release` frees the lists when `save` is not reached.
 */
export type DownloadedXtreamCatalog = {
  counts: { channels: number; movies: number; series: number };
  listedSeries: ReadonlyMap<string, string | null>;
  save(episodeCatalogs: Map<string, XtreamEpisode[]>): Promise<XtreamSyncReport>;
  release(): void;
};

/** iOS, the web and the tests: the catalog is parsed in JavaScript, then compared by `syncXtreamCatalog`. */
export async function downloadXtreamCatalogInJs(playlistId: string, endpoint: string, credentials: XtreamCredentials, onAccount?: (status: SubscriptionStatus) => void, liveOnly = false): Promise<DownloadedXtreamCatalog> {
  // Films and series not chosen yet: the refresh keeps the channels up to date, and downloads nothing else.
  const catalog = await fetchXtreamCatalog(endpoint, credentials, onAccount, liveOnly);
  return {
    counts: { channels: catalog.liveStreams.length, movies: catalog.vodStreams.length, series: catalog.series.length },
    listedSeries: listedXtreamSeries(playlistId, catalog.series),
    save: (episodeCatalogs) => syncXtreamCatalog(playlistId, catalog, episodeCatalogs),
    release() {},
  };
}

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
