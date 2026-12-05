import { File, Paths } from 'expo-file-system';
import { createMMKV } from 'react-native-mmkv';

/**
 * The saved channel catalog, in files of its own: tens of megabytes with a large provider. Read from
 * SQLite it took about 6 s on a TV and held the database meanwhile, so the home screen's films and
 * series waited behind it. It is cut in parts of a few megabytes: Android reads a file whole into
 * memory at about three times its size, and a 45 MB file ran out of memory on the emulator.
 * Its revision is kept apart, so an outdated catalog is never read in vain.
 */
let store: ReturnType<typeof createMMKV> | null = null;
const storage = () => store ??= createMMKV({ id: 'nexusplayer.live-catalog-snapshot' });
const REVISION = 'revision';
const PARTS = 'parts';
// In the cache folder: it can be rebuilt, so it stays out of backups and the system may reclaim it.
const part = (index: number) => new File(Paths.cache, `live-catalog-${index}.json`);
const savedParts = () => storage().getNumber(PARTS) ?? 0;
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export const liveCatalogSnapshot = {
  revision: () => storage().getString(REVISION) ?? null,
  /** The saved parts if they were saved for this revision (or, without one, whatever is saved). */
  async read(revision?: string): Promise<{ revision: string; parts: string[] } | null> {
    const saved = this.revision();
    const count = savedParts();
    if (!saved || !count || (revision !== undefined && saved !== revision)) return null;
    const parts: string[] = [];
    for (let index = 0; index < count; index++) {
      const file = part(index);
      if (!file.exists) return null;
      parts.push(await file.text());
    }
    // Written again while it was read: the parts may belong to another revision.
    return this.revision() === saved ? { revision: saved, parts } : null;
  },
  /** Writes one part per turn of the JavaScript thread, so the screen keeps answering the remote. */
  async write(revision: string, parts: string[]) {
    // The revision goes last: a write cut short leaves no revision, so nothing half-written is read.
    storage().remove(REVISION);
    const before = savedParts();
    for (let index = 0; index < parts.length; index++) {
      part(index).write(parts[index]!);
      storage().set(PARTS, Math.max(before, index + 1));
      await pause();
    }
    for (let index = parts.length; index < before; index++) { const file = part(index); if (file.exists) file.delete(); }
    storage().set(PARTS, parts.length);
    storage().set(REVISION, revision);
  },
  /** After a source is removed: the channels of a removed source must not be shown again. */
  forget() {
    try {
      storage().remove(REVISION);
      for (let index = 0; index < savedParts(); index++) { const file = part(index); if (file.exists) file.delete(); }
      storage().remove(PARTS);
    } catch { /* Nothing saved. */ }
  },
};
