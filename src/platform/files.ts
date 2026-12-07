import { File, Paths } from 'expo-file-system';

/**
 * Files the app can rebuild (kept in the cache folder: out of backups, and the system may reclaim them),
 * and files the user picks. The TV web app has its own version in `files.web.ts`.
 */
export const cacheFiles = {
  async read(name: string): Promise<string | null> {
    const file = new File(Paths.cache, name);
    return file.exists ? file.text() : null;
  },
  async write(name: string, content: string): Promise<void> {
    new File(Paths.cache, name).write(content);
  },
  async remove(name: string): Promise<void> {
    const file = new File(Paths.cache, name);
    if (file.exists) file.delete();
  },
};

/** A file the user picked (a playlist): its size first, so a file too large is refused before it is read. */
export function pickedFile(uri: string): { size: number; bytes(): Promise<Uint8Array> } {
  const file = new File(uri);
  return { size: file.size, bytes: () => file.bytes() };
}
