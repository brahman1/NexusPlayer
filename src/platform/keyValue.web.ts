import type { KeyValueStore } from './keyValue';

/** The TV web app's settings, in the browser's local storage: each value keeps its type. */
export type { KeyValueStore } from './keyValue';

export function createKeyValueStore(id: string, storage: Storage = globalThis.localStorage): KeyValueStore {
  const prefix = `${id}:`;
  const read = (key: string): unknown => {
    const raw = storage.getItem(prefix + key);
    if (raw === null) return undefined;
    try { return JSON.parse(raw); } catch { return undefined; }
  };
  const typed = <T>(key: string, type: string) => { const value = read(key); return typeof value === type ? value as T : undefined; };
  return {
    getString: (key) => typed<string>(key, 'string'),
    getNumber: (key) => typed<number>(key, 'number'),
    getBoolean: (key) => typed<boolean>(key, 'boolean'),
    set: (key, value) => storage.setItem(prefix + key, JSON.stringify(value)),
    remove: (key) => storage.removeItem(prefix + key),
    clearAll: () => {
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index++) { const key = storage.key(index); if (key?.startsWith(prefix)) keys.push(key); }
      for (const key of keys) storage.removeItem(key);
    },
  };
}
