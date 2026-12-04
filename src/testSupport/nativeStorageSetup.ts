// Native boundary only; repository, classification and persistence logic stay real in tests.
jest.mock('../aggregation/worker', () => ({
  normalizeOffThread: async (...args: unknown[]) => jest.requireActual('../aggregation/pipeline').processBatch(...args),
  parseM3uOffThread: async (content: string) => jest.requireActual('../services/m3uParser').parseM3u(content),
  parseM3uBytesOffThread:async(...args:unknown[])=>jest.requireActual('../aggregation/parse').parseM3uBytes(...args),
}));
jest.mock('react-native-mmkv', () => {
  const stores = new Map<string, Map<string, unknown>>();
  return {
    __reset: () => stores.clear(),
    createMMKV: ({ id }: { id: string }) => {
      const values = stores.get(id) ?? new Map<string, unknown>();
      stores.set(id, values);
      return {
        getString: (key: string) => values.get(key), getBoolean: (key: string) => values.get(key),
        getNumber: (key: string) => values.get(key), set: (key: string, value: unknown) => values.set(key, value),
        remove: (key: string) => values.delete(key), clearAll: () => values.clear(),
      };
    },
  };
});
// Animations run on a native UI thread that tests do not have: Reanimated's own stand-ins apply values at once.
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
