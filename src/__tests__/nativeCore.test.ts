describe('nativeCore', () => {
  afterEach(() => {
    jest.resetModules();
    jest.restoreAllMocks();
  });

  function withCore(core: object | null) {
    jest.doMock('../services/nativeCoreModule', () => ({ loadNexusCore: jest.fn(() => core) }));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../services/nativeCore') as typeof import('../services/nativeCore');
  }

  it('stays on the JavaScript path where the core is absent', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { loadNexusCore } = require('../services/nativeCoreModule') as typeof import('../services/nativeCoreModule');
    expect(loadNexusCore()).toBeNull();
    const { nativeCore, checkNativeCore } = withCore(null);
    expect(nativeCore()).toBeNull();
    expect(checkNativeCore()).toBe(false);
  });

  it('logs a round trip with the Rust core', () => {
    const info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
    const countCatalogEntries = jest.fn((text: string) => (JSON.parse(text) as unknown[]).length);
    const nativeMemory = () => ({ rustKb: 3 * 1024, sqliteKb: 40 * 1024, sqlitePeakKb: 90 * 1024, connections: 2 });
    const { nativeCore, checkNativeCore } = withCore({ countCatalogEntries, nativeMemory });
    expect(checkNativeCore()).toBe(true);
    expect(nativeCore()).toBe(nativeCore());
    expect(info).toHaveBeenCalledWith(expect.stringMatching(/^perf:app:core \d+ms \{"entries":3\}$/));
    // Import marks now carry the core's memory.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { perfMark, setNativeMemoryProbe } = require('../services/perfMarkers') as typeof import('../services/perfMarkers');
    const hermes = globalThis as { HermesInternal?: unknown };
    hermes.HermesInternal = { getInstrumentedStats: () => ({ js_heapSize: 1048576 }) };
    try {
      perfMark('movies-ready', Date.now(), { movies: 1 });
      expect(info).toHaveBeenLastCalledWith(expect.stringMatching(/"rustMb":3,"sqliteMb":40,"sqlitePeakMb":90,"connections":2\}$/));
    } finally {
      delete hermes.HermesInternal;
      setNativeMemoryProbe(undefined);
    }
  });

  it('reports a failing call without throwing', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { checkNativeCore } = withCore({ countCatalogEntries: () => { throw new Error('CatalogError'); }, nativeMemory: () => ({ rustKb: 0, sqliteKb: 0, sqlitePeakKb: 0, connections: 0 }) });
    expect(checkNativeCore()).toBe(false);
  });

  it('loads nexus-core on Android, and survives a missing native library', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const core = { countCatalogEntries: jest.fn() };
    jest.doMock('nexus-core', () => core, { virtual: true });
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    expect((require('../services/nativeCoreModule.android') as typeof import('../services/nativeCoreModule.android')).loadNexusCore()).toBe(core);
    jest.resetModules();
    jest.doMock('nexus-core', () => { throw new Error('TurboModuleRegistry: NexusCore not found'); }, { virtual: true });
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    expect((require('../services/nativeCoreModule.android') as typeof import('../services/nativeCoreModule.android')).loadNexusCore()).toBeNull();
  });
});
