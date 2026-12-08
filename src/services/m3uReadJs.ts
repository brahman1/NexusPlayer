import { parseM3uBytesOffThread } from '../aggregation/worker';
import { replaceM3uContent, storeM3uImport, type M3uSourceRow } from '../repositories/M3uImportRepository';
import { translate } from '../i18n';
import type { HttpValidators } from './httpValidators';
import type { PlaylistSyncReport } from './playlistSync';
import { readResponseBytesProgressively } from './progressiveText';

export const MAX_PLAYLIST_BYTES = 25 * 1024 * 1024;

/**
 * An M3U playlist read: what it held, and its channels kept until `store` (first import) or `replace`
 * (refresh) writes them. `release` frees them when neither is reached.
 */
export type ReadM3u = {
  channelCount: number;
  duplicateCount: number;
  ignoredCount: number;
  epgUrls: string[];
  /** `stableId('source', content)`: a local file's identity. */
  fingerprint: string;
  store(source: Omit<M3uSourceRow, 'channelCount'>): Promise<void>;
  replace(playlistId: string, httpValidators?: HttpValidators): Promise<PlaylistSyncReport>;
  release(): void;
};

export const playlistTooLarge = () => new Error(translate('La playlist dépasse la taille maximale de 25 Mo.', 'The playlist exceeds the maximum size of 25 MB.'));
export const playlistUnreadable = () => new Error(translate('Playlist illisible ou encodage non pris en charge. Enregistrez le fichier en UTF-8.', 'Unreadable playlist or unsupported encoding. Save the file as UTF-8.'));

/** iOS, the web and the tests: the playlist is decoded and parsed on the worklet thread, then written in JavaScript. */
export async function readM3uBytesInJs(_playlistId: string, content: Uint8Array, charset?: string | null): Promise<ReadM3u> {
  if (content.byteLength > MAX_PLAYLIST_BYTES) throw playlistTooLarge();
  let result: Awaited<ReturnType<typeof parseM3uBytesOffThread>>;
  try { result = await parseM3uBytesOffThread(content, charset); } catch { throw playlistUnreadable(); }
  return {
    channelCount: result.channels.length,
    duplicateCount: result.duplicateCount,
    ignoredCount: result.ignoredCount,
    epgUrls: result.epgUrls,
    fingerprint: result.fingerprint,
    store: (source) => storeM3uImport({ ...source, channels: result.channels }),
    replace: (playlistId, httpValidators) => replaceM3uContent(playlistId, result.channels, httpValidators),
    release() {},
  };
}

export async function readM3uResponseInJs(playlistId: string, response: Response, charset?: string | null): Promise<ReadM3u> {
  return readM3uBytesInJs(playlistId, await readResponseBytesProgressively(response, MAX_PLAYLIST_BYTES), charset);
}
