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
    const { nativeCore, checkNativeCore } = withCore({ countCatalogEntries });
    expect(checkNativeCore()).toBe(true);
    expect(nativeCore()).toBe(nativeCore());
    expect(info).toHaveBeenCalledWith(expect.stringMatching(/^perf:app:core \d+ms \{"entries":3\}$/));
  });

  it('reports a failing call without throwing', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { checkNativeCore } = withCore({ countCatalogEntries: () => { throw new Error('CatalogError'); } });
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
