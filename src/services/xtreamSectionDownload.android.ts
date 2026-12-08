import { XtreamError, XtreamError_Tags, XtreamSectionReader } from 'nexus-core';
import { storeXtreamSectionFromCore } from '../repositories/XtreamImportRepository';
import type { XtreamCredentials } from '../types/domain';
import { viewerRegion } from './channelPresentation';
import { catalogInvalid, catalogTooManyEntries } from './streamingCatalogJson';
import { invalidXtreamCatalog, streamXtreamSection, type XtreamSection } from './xtreamClient';
import type { DownloadedXtreamSection } from './xtreamSectionDownloadJs';

export type { DownloadedXtreamSection, XtreamSource } from './xtreamSectionDownloadJs';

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
 * Android: the list goes to the Rust core as it downloads. The core reads it, names and sorts its entries
 * and keeps their rows until `save`, which it writes on the transaction's connection. JavaScript never
 * holds the list, which on a large source was hundreds of MB of objects.
 */
export async function downloadXtreamSection(playlistId: string, endpoint: string, credentials: XtreamCredentials, section: XtreamSection): Promise<DownloadedXtreamSection> {
  let reader: XtreamSectionReader | undefined;
  try {
    const count = await streamXtreamSection(endpoint, credentials, section, (categories) => {
      const opened = new XtreamSectionReader(section, playlistId, JSON.stringify(categories) ?? 'null', viewerRegion() ?? undefined, new Date().getTimezoneOffset());
      reader = opened;
      return { push: (bytes) => opened.push(arrayBuffer(bytes)), finish: () => opened.finish() };
    });
    const read = reader!;
    return {
      count,
      save: async (source) => {
        try { return await storeXtreamSectionFromCore(playlistId, read, source && { ...source, channels: count }); }
        finally { read.uniffiDestroy(); }
      },
    };
  } catch (error) {
    reader?.uniffiDestroy();
    throw explainCoreError(error);
  }
}
