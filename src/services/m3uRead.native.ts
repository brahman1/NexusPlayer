import { M3uError, M3uError_Tags, M3uReader } from 'nexus-core';
import { replaceM3uContentFromCore, storeM3uImportFromCore } from '../repositories/M3uImportRepository';
import { translate } from '../i18n';
import { viewerRegion } from './channelPresentation';
import { MAX_PLAYLIST_BYTES, playlistTooLarge, playlistUnreadable, type ReadM3u } from './m3uReadJs';
import { pumpCatalogBytes } from './streamingCatalogJson';

export type { ReadM3u } from './m3uReadJs';

const downloadTooLarge = () => new Error(translate('Le téléchargement dépasse la taille maximale autorisée.', 'The download exceeds the maximum allowed size.'));

/** The core's refusals, in the words the JavaScript path used. */
export function explainM3uError(error: unknown) {
  if (!M3uError.instanceOf(error)) return error;
  switch (error.tag) {
    case M3uError_Tags.Unreadable: return playlistUnreadable();
    case M3uError_Tags.TooLarge: return playlistTooLarge();
    case M3uError_Tags.RecordTooLarge: return new Error('Provider metadata record exceeds limit');
    default: return error;
  }
}

const arrayBuffer = (bytes: Uint8Array) => (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer) as ArrayBuffer;

/**
 * Android, iOS and Apple TV: the playlist goes to the Rust core as it arrives, 64 KB at a time. The core decodes and reads
 * it, names and sorts its channels and keeps their rows; JavaScript never holds the playlist.
 */
async function readWith(playlistId: string, charset: string | null | undefined, feed: (push: (bytes: Uint8Array) => void) => Promise<void>): Promise<ReadM3u> {
  const reader = new M3uReader(playlistId, charset ?? undefined, viewerRegion() ?? undefined);
  let released = false;
  const release = () => { if (!released) { released = true; reader.uniffiDestroy(); } };
  try {
    await feed((bytes) => reader.push(arrayBuffer(bytes)));
    const summary = reader.finish();
    const written = async <T>(write: () => Promise<T>) => {
      try { return await write(); } catch (error) { throw explainM3uError(error); } finally { release(); }
    };
    return {
      channelCount: summary.channels,
      duplicateCount: summary.duplicates,
      ignoredCount: summary.ignored,
      epgUrls: summary.epgUrls,
      fingerprint: summary.fingerprint,
      store: (source) => written(() => storeM3uImportFromCore({ ...source, channelCount: summary.channels }, reader)),
      replace: (id, httpValidators) => written(() => replaceM3uContentFromCore(id, reader, summary.channels, httpValidators)),
      release,
    };
  } catch (error) {
    release();
    throw explainM3uError(error);
  }
}

export async function readM3uBytes(playlistId: string, content: Uint8Array, charset?: string | null): Promise<ReadM3u> {
  if (content.byteLength > MAX_PLAYLIST_BYTES) throw playlistTooLarge();
  return readWith(playlistId, charset, async (push) => {
    for (let offset = 0; offset < content.byteLength; offset += 64 * 1024) push(content.subarray(offset, offset + 64 * 1024));
  });
}

export async function readM3uResponse(playlistId: string, response: Response, charset?: string | null): Promise<ReadM3u> {
  return readWith(playlistId, charset, (push) => pumpCatalogBytes(response, push, MAX_PLAYLIST_BYTES, undefined, downloadTooLarge));
}
