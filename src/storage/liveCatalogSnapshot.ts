import { cacheFiles } from '../platform/files';
import { createKeyValueStore, type KeyValueStore } from '../platform/keyValue';

/**
 * The saved channel catalog, in files of its own: tens of megabytes with a large provider. Read from
 * SQLite it took about 6 s on a TV and held the database meanwhile, so the home screen's films and
 * series waited behind it. It is cut in parts of a few megabytes: Android reads a file whole into
 * memory at about three times its size, and a 45 MB file ran out of memory on the emulator.
 * Its revision is kept apart, so an outdated catalog is never read in vain.
 */
let store: KeyValueStore | null = null;
const storage = () => store ??= createKeyValueStore('nexusplayer.live-catalog-snapshot');
const REVISION = 'revision';
const PARTS = 'parts';
// In the cache folder: it can be rebuilt, so it stays out of backups and the system may reclaim it.
const part = (index: number) => `live-catalog-${index}.json`;
const savedParts = () => storage().getNumber(PARTS) ?? 0;
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export const liveCatalogSnapshot = {
  revision: () => storage().getString(REVISION) ?? null,
  /** The saved parts if they were saved for this revision (or, without one, whatever is saved). */
  async read(revision?: string): Promise<{ revision: string; parts: string[] } | null> {
    const saved = this.revision();
    const count = savedParts();
    if (!saved || !count || (revision !== undefined && saved !== revision)) return null;
    // One part at a time: Android holds about three times a part in memory while reading it. Reading four
    // at once saved 0.15 s of 2 s on a TV emulator (the cost is the size read, not the order).
    const parts: string[] = [];
    for (let index = 0; index < count; index++) {
      const text = await cacheFiles.read(part(index));
      if (text === null) return null;
      parts.push(text);
    }
    // Written again while it was read: the parts may belong to another revision.
    return this.revision() === saved ? { revision: saved, parts } : null;
  },
  /**
   * The saved parts from `from` on, one at a time, to `consume` while the next one is read (reading 26 MB took
   * 0.55 s and decoding it 0.4 s on a TV emulator, one after the other), until `consume` answers false.
   * False when nothing was saved for this revision or a part is missing.
   */
  async readEach(revision: string, consume: (part: string, index: number) => boolean | void, from = 0): Promise<boolean> {
    const count = savedParts();
    if (this.revision() !== revision || !count) return false;
    let next = from < count ? cacheFiles.read(part(from)) : null;
    for (let index = from; index < count; index++) {
      const text = await next;
      if (text === null) return false;
      // The next part is read while this one is consumed; one too many at most when it stops here.
      next = index + 1 < count ? cacheFiles.read(part(index + 1)) : null;
      if (consume(text, index) === false) break;
    }
    // Written again while it was read: the parts may belong to another revision.
    return this.revision() === revision;
  },
  /** Writes one part per turn of the JavaScript thread, so the screen keeps answering the remote. */
  async write(revision: string, parts: string[]) {
    // The revision goes last: a write cut short leaves no revision, so nothing half-written is read.
    storage().remove(REVISION);
    const before = savedParts();
    for (let index = 0; index < parts.length; index++) {
      await cacheFiles.write(part(index), parts[index]!);
      storage().set(PARTS, Math.max(before, index + 1));
      await pause();
    }
    for (let index = parts.length; index < before; index++) await cacheFiles.remove(part(index));
    storage().set(PARTS, parts.length);
    storage().set(REVISION, revision);
  },
  /** After a source is removed: the channels of a removed source must not be shown again. */
  async forget() {
    try {
      storage().remove(REVISION);
      for (let index = 0; index < savedParts(); index++) await cacheFiles.remove(part(index));
      storage().remove(PARTS);
    } catch { /* Nothing saved. */ }
  },
};
