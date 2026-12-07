import { createMMKV } from 'react-native-mmkv';

/**
 * Small synchronous settings and markers, one store per id. On a phone, a TV box or an Apple TV it is
 * MMKV; the TV web app (Samsung, LG) has its own version in `keyValue.web.ts`, so the rest of the app
 * never names the engine.
 */
export type KeyValueStore = {
  getString(key: string): string | undefined;
  getNumber(key: string): number | undefined;
  getBoolean(key: string): boolean | undefined;
  set(key: string, value: string | number | boolean): void;
  remove(key: string): void;
  clearAll(): void;
};

export function createKeyValueStore(id: string): KeyValueStore {
  return createMMKV({ id });
}
