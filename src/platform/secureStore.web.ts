/**
 * Secrets on the TV web app (Samsung, LG): no keychain there. Each value is encrypted (AES-GCM) with a key
 * the browser generates and keeps in IndexedDB without ever letting it be read out (`extractable: false`):
 * the stored text alone, copied from local storage, reveals nothing.
 */
type KeyHolder = { load(): Promise<CryptoKey | undefined>; save(key: CryptoKey): Promise<void> };

const PREFIX = 'nexus.secret:';

function indexedDbKeys(): KeyHolder {
  const open = () => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('nexusplayer-secrets', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const run = async <T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest) => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const request = act(db.transaction('keys', mode).objectStore('keys'));
        request.onsuccess = () => resolve(request.result as T);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  };
  return {
    load: () => run<CryptoKey | undefined>('readonly', (store) => store.get('main')),
    save: async (key) => { await run('readwrite', (store) => store.put(key, 'main')); },
  };
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

export function createSecretStore(storage: Storage = globalThis.localStorage, keys: KeyHolder = indexedDbKeys()) {
  let key: Promise<CryptoKey> | null = null;
  const mainKey = () => key ??= (async () => {
    const saved = await keys.load();
    if (saved) return saved;
    const created = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await keys.save(created);
    return created;
  })();
  return {
    async readSecret(name: string): Promise<string | null> {
      const stored = storage.getItem(PREFIX + name);
      if (!stored) return null;
      try {
        const [iv, data] = stored.split('.').map(fromBase64) as [Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>];
        return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await mainKey(), data));
      } catch { return null; }
    },
    async saveSecret(name: string, value: string): Promise<void> {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await mainKey(), new TextEncoder().encode(value)));
      storage.setItem(PREFIX + name, `${toBase64(iv)}.${toBase64(data)}`);
    },
    async deleteSecret(name: string): Promise<void> { storage.removeItem(PREFIX + name); },
  };
}

let shared: ReturnType<typeof createSecretStore> | null = null;
const secrets = () => shared ??= createSecretStore();
export const readSecret = (name: string) => secrets().readSecret(name);
// A TV web app has no other device to restore to: every secret already stays on this one.
export const saveSecret = (name: string, value: string, _options: { deviceOnly?: boolean } = {}) => secrets().saveSecret(name, value);
export const deleteSecret = (name: string) => secrets().deleteSecret(name);
