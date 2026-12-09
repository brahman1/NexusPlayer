// Native boundary only; repository, classification and persistence logic stay real in tests.
// Expo's fetch loads Expo's native logger, which tests do not have: the warning says nothing about
// the app, and comes late when a suite ends before something reads the global `fetch`.
const warn = console.warn.bind(console);
console.warn = (...args: unknown[]) => {
  if (typeof args[0] === 'string' && args[0].includes("requiring the 'ExpoModulesCoreJSLogger' module")) return;
  warn(...args);
};
// jest-expo resolves files as on iOS, where the Rust core now runs; Node has no core. The tests run the JavaScript
// paths, and load the core's by their names (`*.native`, `sqliteDriver.android`, `sqliteDriver.ios`).
jest.mock('../storage/sqliteDriver', () => jest.requireActual('../storage/sqliteDriver.ts'));
jest.mock('../services/nativeCoreModule', () => jest.requireActual('../services/nativeCoreModule.ts'));
jest.mock('../services/m3uRead', () => jest.requireActual('../services/m3uRead.ts'));
jest.mock('../services/xtreamSectionDownload', () => jest.requireActual('../services/xtreamSectionDownload.ts'));
jest.mock('../services/guideReader', () => jest.requireActual('../services/guideReader.ts'));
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
// The connection: Wi-Fi unless a test says otherwise (the library's own mock is a metered 3G phone).
jest.mock('@react-native-community/netinfo', () => {
  const wifi = { type: 'wifi', isConnected: true, isInternetReachable: true, details: { isConnectionExpensive: false } };
  return { __esModule: true, default: { fetch: jest.fn(async () => wifi), addEventListener: jest.fn(() => jest.fn()) }, useNetInfo: jest.fn(() => wifi) };
});
// Files live in memory: the saved channel catalog is written and read back like on a device.
jest.mock('expo-file-system', () => {
  const files = new Map<string, string>();
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = parts.map((part) => typeof part === 'string' ? part : part.uri).join('/'); }
    get exists() { return files.has(this.uri); }
    async text() { const value = files.get(this.uri); if (value === undefined) throw new Error('Missing file'); return value; }
    textSync() { return files.get(this.uri) ?? ''; }
    write(content: string) { files.set(this.uri, content); }
    delete() { files.delete(this.uri); }
  }
  return { __reset: () => files.clear(), File, Paths: { document: { uri: 'document' }, cache: { uri: 'cache' } } };
});
// Animations run on a native UI thread that tests do not have: Reanimated's own stand-ins apply values at once.
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
// Each test starts without saved files.
beforeEach(() => (jest.requireMock('expo-file-system') as { __reset: () => void }).__reset());
