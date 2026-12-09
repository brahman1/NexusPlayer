import { GuideError, XmltvReader } from 'nexus-core';
import { translate } from '../i18n';
import type { CoreGuideReader } from './guideReader';

export type { CoreGuideReader } from './guideReader';

const arrayBuffer = (bytes: Uint8Array) => (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer) as ArrayBuffer;

/** The core's refusal of a guide, in the words the JavaScript reader used. */
function explain(error: unknown) {
  return GuideError.Compressed.instanceOf(error) ? new Error(translate('Le guide TV compressé est invalide.', 'The compressed TV guide is invalid.')) : error;
}

/** Android, iOS and Apple TV: the guide goes to the Rust core as it downloads, gzip included; JavaScript only passes the bytes on. */
export function createCoreGuideReader(channels: string[], from: string, to: string): CoreGuideReader | null {
  const reader = new XmltvReader(channels, from, to);
  return {
    // Unpacked and read on a thread of the core: the screens stay smooth while the guide arrives.
    push: (bytes) => reader.pushAsync(arrayBuffer(bytes)).catch((error: unknown) => { throw explain(error); }),
    finish: () => reader.finish(),
    programmes: () => reader.programmes(),
    titles: () => JSON.parse(reader.titles()) as string[],
    async store(connection, playlistId, syncStamp) {
      if (!connection.storeGuideProgrammes) throw new Error('This connection cannot store a guide read by the core');
      return connection.storeGuideProgrammes(reader, playlistId, syncStamp);
    },
    close: () => reader.uniffiDestroy(),
  };
}
