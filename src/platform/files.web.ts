/**
 * Files on the TV web app (Samsung, LG): the rebuildable ones in IndexedDB (local storage holds a few
 * megabytes only), the picked ones read from the address the file picker gives.
 */
const open = () => new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('nexusplayer-cache', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('files');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = act(db.transaction('files', mode).objectStore('files'));
      request.onsuccess = () => resolve(request.result as T);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export const cacheFiles = {
  async read(name: string): Promise<string | null> { return (await run<string | undefined>('readonly', (store) => store.get(name))) ?? null; },
  async write(name: string, content: string): Promise<void> { await run('readwrite', (store) => store.put(content, name)); },
  async remove(name: string): Promise<void> { await run('readwrite', (store) => store.delete(name)); },
};

export function pickedFile(uri: string, size = 0): { size: number; bytes(): Promise<Uint8Array> } {
  return { size, bytes: async () => new Uint8Array(await (await fetch(uri)).arrayBuffer()) };
}
