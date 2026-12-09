import { XtreamError, XtreamError_Tags, XtreamSectionReader } from 'nexus-core';
import { storeXtreamSectionFromCore } from '../repositories/XtreamImportRepository';
import { syncXtreamCatalogFromCore } from '../repositories/XtreamSyncRepository';
import type { XtreamCredentials } from '../types/domain';
import { viewerRegion } from './channelPresentation';
import { catalogInvalid, catalogTooManyEntries } from './streamingCatalogJson';
import type { SubscriptionStatus } from './subscriptionStatus';
import { invalidXtreamCatalog, streamXtreamSection, verifyXtreamAccount, type XtreamSection } from './xtreamClient';
import type { DownloadedXtreamCatalog, DownloadedXtreamSection } from './xtreamSectionDownloadJs';

export type { DownloadedXtreamCatalog, DownloadedXtreamSection, XtreamSource } from './xtreamSectionDownloadJs';

/** The core's refusals, in the words the JavaScript reader used. */
export function explainCoreError(error: unknown) {
  if (!XtreamError.instanceOf(error)) return error;
  switch (error.tag) {
    case XtreamError_Tags.Malformed: return catalogInvalid();
    case XtreamError_Tags.InvalidEntry: return invalidXtreamCatalog();
    case XtreamError_Tags.TooManyEntries: return catalogTooManyEntries();
    case XtreamError_Tags.RecordTooLarge: return new Error('Provider metadata record exceeds limit');
    default: return error;
  }
}

const arrayBuffer = (bytes: Uint8Array) => (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer) as ArrayBuffer;

/**
 * Android, iOS and Apple TV: the list goes to the Rust core as it downloads. The core reads it, names and sorts its entries
 * and keeps their rows until `save`, which it writes on the transaction's connection. JavaScript never
 * holds the list, which on a large source was hundreds of MB of objects.
 */
/** One list read by the core as it downloads; the reader joins `opened` as soon as it exists. */
async function readSection(playlistId: string, endpoint: string, credentials: XtreamCredentials, section: XtreamSection, opened: XtreamSectionReader[]) {
  let reader: XtreamSectionReader | undefined;
  const count = await streamXtreamSection(endpoint, credentials, section, (categories) => {
    const created = new XtreamSectionReader(section, playlistId, JSON.stringify(categories) ?? 'null', viewerRegion() ?? undefined, new Date().getTimezoneOffset());
    reader = created;
    opened.push(created);
    // A stalled list is read again into a new reader: the half-fed one is freed at once.
    const abandon = () => { const at = opened.indexOf(created); if (at >= 0) opened.splice(at, 1); created.uniffiDestroy(); };
    // Read on a thread of the core, a megabyte at a time: the screens stay smooth during the movies and series.
    return { push: (bytes) => created.pushAsync(arrayBuffer(bytes)), finish: () => created.finish(), abandon, sliceBytes: 1024 * 1024 };
  });
  return { reader: reader!, count };
}

/** A list left empty on purpose: films and series of a source that has only its channels. */
function emptySection(playlistId: string, section: XtreamSection, opened: XtreamSectionReader[]) {
  const reader = new XtreamSectionReader(section, playlistId, '[]', viewerRegion() ?? undefined, new Date().getTimezoneOffset());
  opened.push(reader);
  reader.push(arrayBuffer(new TextEncoder().encode('[]')));
  return { reader, count: reader.finish() };
}

export async function downloadXtreamSection(playlistId: string, endpoint: string, credentials: XtreamCredentials, section: XtreamSection): Promise<DownloadedXtreamSection> {
  const opened: XtreamSectionReader[] = [];
  try {
    const { reader: read, count } = await readSection(playlistId, endpoint, credentials, section, opened);
    return {
      count,
      save: async (source) => {
        try { return await storeXtreamSectionFromCore(playlistId, section, read, source && { ...source, channels: count }); }
        finally { read.uniffiDestroy(); }
      },
    };
  } catch (error) {
    opened.forEach((reader) => reader.uniffiDestroy());
    throw explainCoreError(error);
  }
}

/**
 * Android, iOS and Apple TV: a refresh's three lists go to the core as they download, one after the other. The core keeps
 * their rows; `save` has it compare them with the stored catalog and write only what changed.
 */
export async function downloadXtreamCatalog(playlistId: string, endpoint: string, credentials: XtreamCredentials, onAccount?: (status: SubscriptionStatus) => void, liveOnly = false): Promise<DownloadedXtreamCatalog> {
  const account = await verifyXtreamAccount(endpoint, credentials);
  onAccount?.(account);
  const opened: XtreamSectionReader[] = [];
  const release = () => opened.splice(0).forEach((reader) => reader.uniffiDestroy());
  try {
    const live = await readSection(playlistId, endpoint, credentials, 'live', opened);
    // Films and series not chosen yet: the refresh keeps the channels up to date, and downloads nothing else.
    const movies = liveOnly ? emptySection(playlistId, 'vod', opened) : await readSection(playlistId, endpoint, credentials, 'vod', opened);
    const series = liveOnly ? emptySection(playlistId, 'series', opened) : await readSection(playlistId, endpoint, credentials, 'series', opened);
    const listedSeries = new Map(series.reader.listedSeries().map((item) => [item.id, item.addedAt ?? null]));
    return {
      counts: { channels: live.count, movies: movies.count, series: series.count },
      listedSeries,
      save: async (episodeCatalogs) => {
        try {
          return await syncXtreamCatalogFromCore(playlistId, { live: live.reader, movies: movies.reader, series: series.reader }, live.count, new Set(listedSeries.keys()), episodeCatalogs);
        } catch (error) {
          throw explainCoreError(error);
        } finally {
          release();
        }
      },
      release,
    };
  } catch (error) {
    release();
    throw explainCoreError(error);
  }
}
