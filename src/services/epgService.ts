import { Inflate } from 'pako';
import { replaceEpg } from '../repositories/EpgRepository';
import { readHttpValidators } from './httpValidators';
import { parseXmltv } from './xmltvParser';
import { translate } from '../i18n';
import { withHttpResponse } from './httpRequest';
import { readResponseBytesProgressively } from './progressiveText';

const MAX_EPG_BYTES = 50 * 1024 * 1024;

export function decodeXmltvBytes(bytes: Uint8Array, maxBytes = MAX_EPG_BYTES) {
  if (bytes.byteLength > maxBytes) throw new Error(translate('Le guide TV dépasse la taille maximale autorisée.', 'The TV guide exceeds the maximum allowed size.'));
  // Some transports have already uncompressed a gzip response, even if its
  // URL or headers still say gzip. Inspect bytes, not the suffix/header.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  const inflater = new Inflate({ chunkSize: 16_384 });
  const decoder = new TextDecoder(); const parts: string[] = []; let total = 0;
  inflater.onData = (chunk) => {
    total += chunk.byteLength;
    if (total > maxBytes) throw new Error(translate('Le guide TV décompressé dépasse la taille maximale autorisée.', 'The decompressed TV guide exceeds the maximum allowed size.'));
    parts.push(decoder.decode(chunk, { stream: true }));
  };
  inflater.push(bytes, true);
  if (inflater.err) throw new Error(translate('Le guide TV compressé est invalide.', 'The compressed TV guide is invalid.'));
  parts.push(decoder.decode()); return parts.join('');
}

export async function importXmltv(playlistId: string, endpoint: string, signal?: AbortSignal) {
  const { xml, validators } = await withHttpResponse(endpoint, async (response) => {
    if (!response.ok) throw new Error(translate(`Le guide TV a répondu avec le statut ${response.status}.`, `The TV guide responded with status ${response.status}.`));
    return { xml: decodeXmltvBytes(await readResponseBytesProgressively(response, MAX_EPG_BYTES)), validators: readHttpValidators(response.headers) };
  }, { signal, timeoutMs: 60_000, headers: { Accept: 'application/xml, text/xml, application/gzip' } });
  const programmes = parseXmltv(xml);
  if (programmes.length === 0) throw new Error(translate('Aucun programme XMLTV valide trouvé.', 'No valid XMLTV program found.'));
  await replaceEpg(playlistId, endpoint, programmes, validators);
  return programmes.length;
}
