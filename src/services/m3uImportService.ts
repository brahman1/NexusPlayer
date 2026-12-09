import { withBackgroundWork } from './backgroundWork';
import { pickedFile } from '../platform/files';
import { fetch } from 'expo/fetch';

import {
  markPlaylistSyncFailed,
  markPlaylistUnchanged,
  setPlaylistSyncing,
} from '../repositories/M3uImportRepository';
import type { Playlist } from '../types/domain';
import { createId } from '../utils/ids';
import {
  createConditionalHeaders,
  readHttpValidators,
  type HttpValidators,
} from './httpValidators';
import { readM3uBytes, readM3uResponse, type ReadM3u } from './m3uRead';
import { MAX_PLAYLIST_BYTES } from './m3uReadJs';
import { fingerprintRemoteEndpoint } from './sourceIdentity';
import { importXmltv } from './epgService';
import { translate } from '../i18n';
import { safeErrorMessage } from './safeError';
import { beginImportMarks, perfMark } from './perfMarkers';

const DOWNLOAD_TIMEOUT_MS = 60_000;

export type M3uImportReport = { playlistId: string; channelCount: number; duplicateCount: number; ignoredCount: number; epgUrls: string[] };

/** Refuses a playlist without a usable channel, freeing what was read. */
function usable(playlist: ReadM3u) {
  if (playlist.channelCount === 0) {
    playlist.release();
    throw new Error(translate('Aucune chaîne HTTP ou HTTPS valide n’a été trouvée dans cette playlist.', 'No valid HTTP or HTTPS channel was found in this playlist.'));
  }
  return playlist;
}

const reportOf = (playlistId: string, playlist: ReadM3u): M3uImportReport =>
  ({ playlistId, channelCount: playlist.channelCount, duplicateCount: playlist.duplicateCount, ignoredCount: playlist.ignoredCount, epgUrls: playlist.epgUrls });

/** Downloads a playlist and reads it as it arrives (`playlistId` names its rows). */
async function downloadM3u(
  url: string,
  playlistId: string,
  externalSignal?: AbortSignal,
  previousValidators?: HttpValidators,
) {
  const controller = new AbortController();
  const cancelFromOutside = () => controller.abort();
  externalSignal?.addEventListener('abort', cancelFromOutside, { once: true });
  if (externalSignal?.aborted) controller.abort();
  const timeout = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'audio/x-mpegurl, application/vnd.apple.mpegurl, text/plain',
        ...createConditionalHeaders(previousValidators),
      },
    });
    const httpValidators = readHttpValidators(response.headers, previousValidators);
    if (response.status === 304) {
      return { kind: 'not-modified' as const, httpValidators };
    }
    if (!response.ok) throw new Error(translate(`Le serveur a répondu avec le statut ${response.status}.`, `The server responded with status ${response.status}.`));

    const announcedSize = Number(response.headers.get('content-length') ?? 0);
    if (announcedSize > MAX_PLAYLIST_BYTES) {
      throw new Error(translate('La playlist distante dépasse la taille maximale de 25 Mo.', 'The remote playlist exceeds the maximum size of 25 MB.'));
    }
    const charset = response.headers.get('content-type')?.match(/charset\s*=\s*["']?([^;"'\s]+)/i)?.[1];
    return {
      kind: 'content' as const,
      playlist: usable(await readM3uResponse(playlistId, response, charset)),
      httpValidators,
    };
  } catch (error) {
    if (externalSignal?.aborted) throw new Error(translate('Import annulé.', 'Import canceled.'));
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(translate('Le téléchargement a dépassé 60 secondes.', 'The download exceeded 60 seconds.'));
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', cancelFromOutside);
  }
}

export async function importM3uFromUrl(name: string, url: string, signal?: AbortSignal) {
  return withBackgroundWork(() => importM3uFromUrlNow(name, url, signal));
}

async function importM3uFromUrlNow(name: string, url: string, signal?: AbortSignal) {
  const startedAt = Date.now();
  beginImportMarks('m3u', startedAt);
  const playlistId = createId('playlist');
  const download = await downloadM3u(url, playlistId, signal);
  if (download.kind === 'not-modified') {
    throw new Error(translate('Le serveur a refusé de renvoyer la playlist lors du premier import.', 'The server refused to return the playlist during the first import.'));
  }
  const { playlist } = download;
  perfMark('m3u-read', startedAt, { channels: playlist.channelCount });
  await playlist.store({
    playlistId,
    name,
    sourceKind: 'm3u-url',
    endpoint: url,
    sourceFingerprint: fingerprintRemoteEndpoint(url),
    httpValidators: download.httpValidators,
  });
  perfMark('m3u-ready', startedAt, { channels: playlist.channelCount });
  if (playlist.epgUrls[0]) {
    const guideAt = Date.now();
    try { await importXmltv(playlistId, playlist.epgUrls[0], signal); perfMark('guide', guideAt); } catch { /* La playlist reste utilisable sans guide. */ }
  }
  return reportOf(playlistId, playlist);
}

export async function importM3uFromFile(name: string, uri: string, size?: number) {
  return withBackgroundWork(() => importM3uFromFileNow(name, uri, size));
}

async function importM3uFromFileNow(name: string, uri: string, size?: number) {
  if (size && size > MAX_PLAYLIST_BYTES) throw new Error(translate('Le fichier dépasse la taille maximale de 25 Mo.', 'The file exceeds the maximum size of 25 MB.'));
  const startedAt = Date.now();
  beginImportMarks('m3u', startedAt);
  const file=pickedFile(uri);
  if(file.size>MAX_PLAYLIST_BYTES)throw new Error(translate('Le fichier dépasse la taille maximale de 25 Mo.','The file exceeds the maximum size of 25 MB.'));
  const content = await file.bytes();
  // A picker that gives no size (the TV web app): checked once read.
  if(content.byteLength>MAX_PLAYLIST_BYTES)throw new Error(translate('Le fichier dépasse la taille maximale de 25 Mo.','The file exceeds the maximum size of 25 MB.'));
  const playlistId = createId('playlist');
  const playlist = usable(await readM3uBytes(playlistId, content));
  perfMark('m3u-read', startedAt, { channels: playlist.channelCount });
  await playlist.store({
    playlistId,
    name,
    sourceKind: 'm3u-file',
    endpoint: uri,
    sourceFingerprint: playlist.fingerprint,
  });
  perfMark('m3u-ready', startedAt, { channels: playlist.channelCount });
  if (playlist.epgUrls[0]) {
    const guideAt = Date.now();
    try { await importXmltv(playlistId, playlist.epgUrls[0]); perfMark('guide', guideAt); } catch { /* Import EPG relançable séparément. */ }
  }
  return reportOf(playlistId, playlist);
}

export async function refreshM3uPlaylist(playlist: Playlist, signal?: AbortSignal) {
  return withBackgroundWork(() => refreshM3uPlaylistNow(playlist, signal));
}

async function refreshM3uPlaylistNow(playlist: Playlist, signal?: AbortSignal) {
  if (playlist.sourceKind !== 'm3u-url' || !playlist.endpoint) {
    throw new Error(translate('Pour actualiser un fichier local, importez-le de nouveau depuis l’appareil.', 'To refresh a local file, import it again from the device.'));
  }

  const startedAt = Date.now();
  beginImportMarks('refresh', startedAt);
  await setPlaylistSyncing(playlist.id);
  try {
    const download = await downloadM3u(playlist.endpoint, playlist.id, signal, {
      etag: playlist.httpEtag,
      lastModified: playlist.httpLastModified,
    });
    if (download.kind === 'not-modified') {
      await markPlaylistUnchanged(playlist.id, download.httpValidators);
      return {
        added: 0,
        modified: 0,
        removed: 0,
        unchanged: playlist.channelCount,
        total: playlist.channelCount,
        notModified: true,
      };
    }
    perfMark('refresh-downloaded', startedAt, { channels: download.playlist.channelCount });
    const savingAt = Date.now();
    const report = await download.playlist.replace(playlist.id, download.httpValidators);
    perfMark('refresh-saved', savingAt, { added: report.added, modified: report.modified, removed: report.removed, unchanged: report.unchanged });
    perfMark('refresh-done', startedAt);
    return { ...report, total: download.playlist.channelCount, notModified: false };
  } catch (error) {
    const message = safeErrorMessage(error);
    await markPlaylistSyncFailed(playlist.id, message);
    throw error;
  }
}
