import { createKeyValueStore } from '../platform/keyValue.web';
import { createSecretStore } from '../platform/secureStore.web';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { webcrypto } = require('node:crypto') as { webcrypto: Crypto };

/** The browser's local storage, in memory. */
function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
    clear: () => values.clear(),
  };
}

describe('the TV web app storage (Samsung, LG)', () => {
  it('keeps each setting with its type, store by store', () => {
    const storage = memoryStorage();
    const home = createKeyValueStore('nexusplayer.home', storage);
    const other = createKeyValueStore('nexusplayer.other', storage);
    home.set('name', 'Salon'); home.set('count', 3); home.set('on', false);
    other.set('name', 'Chambre');
    expect([home.getString('name'), home.getNumber('count'), home.getBoolean('on')]).toEqual(['Salon', 3, false]);
    // A value read with another type is no value: never a number taken for text.
    expect([home.getString('count'), home.getNumber('name'), home.getString('missing')]).toEqual([undefined, undefined, undefined]);
    home.clearAll();
    expect(home.getString('name')).toBeUndefined();
    expect(other.getString('name')).toBe('Chambre');
  });

  it('stores secrets encrypted, and reads them back with the key kept apart', async () => {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
    const storage = memoryStorage();
    let kept: CryptoKey | undefined;
    const keys = { load: async () => kept, save: async (key: CryptoKey) => { kept = key; } };
    const secrets = createSecretStore(storage, keys);
    await secrets.saveSecret('nexusplayer.source.s1.credentials', '{"username":"bench","password":"bench-local"}');
    const stored = [...Array(storage.length)].map((_, index) => storage.getItem(storage.key(index)!)).join();
    expect(stored).not.toMatch(/bench/);
    // Another start of the app: the same key, read from where it is kept.
    await expect(createSecretStore(storage, keys).readSecret('nexusplayer.source.s1.credentials')).resolves.toBe('{"username":"bench","password":"bench-local"}');
    await secrets.deleteSecret('nexusplayer.source.s1.credentials');
    await expect(secrets.readSecret('nexusplayer.source.s1.credentials')).resolves.toBeNull();
    // Copied to another device (another key), the stored text reads as nothing.
    await secrets.saveSecret('nexus.catalog.parental.pin', '1234');
    await expect(createSecretStore(storage, { load: async () => undefined, save: async () => undefined }).readSecret('nexus.catalog.parental.pin')).resolves.toBeNull();
  });
});
