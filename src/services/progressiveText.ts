import { translate } from '../i18n';

import { decodePlaylistBytes,playlistDecoder,type PlaylistDecoder } from '../aggregation/encoding';
export { decodePlaylistBytes,playlistDecoder } from '../aggregation/encoding';

export async function readResponseBytesProgressively(response: Response, maxBytes: number) {
  if (Number(response.headers.get('content-length') ?? 0) > maxBytes) throw new Error(translate('Le téléchargement dépasse la taille maximale autorisée.', 'The download exceeds the maximum allowed size.'));
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) throw new Error(translate('Le téléchargement dépasse la taille maximale autorisée.', 'The download exceeds the maximum allowed size.'));
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > maxBytes) { await reader.cancel(); throw new Error(translate('Le téléchargement dépasse la taille maximale autorisée.', 'The download exceeds the maximum allowed size.')); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } finally { reader.releaseLock(); }
}

export async function readResponseTextProgressively(response: Response, maxBytes: number, strictPlaylistEncoding=false) {
  const charset=response.headers.get('content-type')?.match(/charset\s*=\s*["']?([^;"'\s]+)/i)?.[1];
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) throw new Error(translate('Le téléchargement dépasse la taille maximale autorisée.', 'The download exceeds the maximum allowed size.'));
    return strictPlaylistEncoding?decodePlaylistBytes(bytes,charset):new TextDecoder().decode(bytes);
  }
  const reader = response.body.getReader();
  let decoder:PlaylistDecoder|null = strictPlaylistEncoding?null:new TextDecoder();
  let prefix=new Uint8Array(0);
  const chunks: string[] = [];
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        throw new Error(translate('Le téléchargement dépasse la taille maximale autorisée.', 'The download exceeds the maximum allowed size.'));
      }
      let chunk=value;
      if(!decoder){const head=new Uint8Array(prefix.length+value.length);head.set(prefix);head.set(value,prefix.length);if(head.length<3){prefix=head;continue;}chunk=head;prefix=new Uint8Array(0);decoder=playlistDecoder(head[0]===0xff&&head[1]===0xfe?'utf-16le':head[0]===0xfe&&head[1]===0xff?'utf-16be':charset);}
      chunks.push(decoder.decode(chunk, { stream: true }));
    }
    chunks.push(decoder?.decode()??(prefix.length?decodePlaylistBytes(prefix,charset):''));
    return chunks.join('');
  } finally {
    reader.releaseLock();
  }
}
