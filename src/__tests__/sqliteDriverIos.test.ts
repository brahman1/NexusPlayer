// The iOS and Apple TV driver: the Rust core opens the file where expo-sqlite kept it, so an installed app keeps its
// database when the core replaces expo-sqlite.
const mockOpened: string[] = [];
const mockConnection = { exec: async () => undefined, close: async () => undefined };

jest.mock('nexus-core', () => ({ openDatabase: jest.fn(async (path: string) => { mockOpened.push(path); return mockConnection; }) }), { virtual: true });

// The test setup sends `../storage/sqliteDriver` (this very file under iOS rules) to expo-sqlite's driver.
const driver = jest.requireActual('../storage/sqliteDriver.ios') as typeof import('../storage/sqliteDriver.ios');

describe('sqliteDriver.ios', () => {
  beforeEach(() => { mockOpened.length = 0; });

  it('keeps the database in Documents on iPhone and in Caches on Apple TV, like expo-sqlite', () => {
    // Paths.document and Paths.cache come from expo-file-system (mocked as `document` and `cache` in the tests).
    expect(driver.databaseFolderUri(false)).toBe('document');
    expect(driver.databaseFolderUri(true)).toBe('cache');
    const documents = 'file:///var/mobile/Containers/Data/Application/0A1B/Documents/';
    expect(driver.databasePath('nexusplayer.db', documents)).toBe('/var/mobile/Containers/Data/Application/0A1B/Documents/SQLite/nexusplayer.db');
  });

  it('opens the file in the core, and one more connection per exclusive transaction', async () => {
    const db = await driver.openDatabaseAsync('nexusplayer.db');
    expect(db).toBeInstanceOf(driver.CoreDatabase);
    expect(mockOpened).toEqual(['document/SQLite/nexusplayer.db']);
    await db.withExclusiveTransactionAsync(async () => undefined);
    expect(mockOpened).toEqual(['document/SQLite/nexusplayer.db', 'document/SQLite/nexusplayer.db']);
  });
});
