import { openSqlite, type Sqlite } from '../testSupport/sqliteConnection';

// The Android driver against a stand-in for the Rust core's connection, on Node's SQLite: what the adapter sends
// (SQL, parameters as JSON) and how it reads the core's answers (rows as JSON).
const opened: { path: string; calls: string[] }[] = [];
const files = new Map<string, Sqlite>();

function mockConnection(path: string) {
  const db = files.get(path) ?? openSqlite();
  files.set(path, db);
  const record = { path, calls: [] as string[] };
  opened.push(record);
  const values = (params: string) => JSON.parse(params) as (string | number | null)[];
  return {
    exec: async (sql: string) => { record.calls.push(sql); db.exec(sql); },
    run: async (sql: string, params: string) => {
      record.calls.push(`${sql} ${params}`);
      const result = db.prepare(sql).run(...values(params));
      return { changes: Number(result.changes), lastInsertRowId: 0 };
    },
    query: async (sql: string, params: string) => JSON.stringify(db.prepare(sql).all(...values(params))),
    queryFirst: async (sql: string, params: string) => JSON.stringify(db.prepare(sql).get(...values(params)) ?? null),
    prepare: async (sql: string) => { record.calls.push(`prepare ${sql}`); db.prepare(sql); },
    finalize: async (sql: string) => { record.calls.push(`finalize ${sql}`); },
    close: async () => { record.calls.push('close'); },
  };
}

jest.mock('nexus-core', () => ({ openDatabase: jest.fn(async (path: string) => mockConnection(path)) }), { virtual: true });

// eslint-disable-next-line @typescript-eslint/no-require-imports
const driver = require('../storage/sqliteDriver.android') as typeof import('../storage/sqliteDriver.android');

describe('sqliteDriver.android', () => {
  beforeEach(() => { opened.length = 0; files.clear(); });

  it('opens the file where expo-sqlite kept it', async () => {
    expect(driver.databasePath('nexusplayer.db', 'file:///data/user/0/com.nexusplayer.app/files/')).toBe('/data/user/0/com.nexusplayer.app/files/SQLite/nexusplayer.db');
    expect(driver.databasePath('a.db', 'file:///data/user/0/x/My%20files')).toBe('/data/user/0/x/My files/SQLite/a.db');
    await driver.openDatabaseAsync('nexusplayer.db');
    // Paths.document comes from expo-file-system (mocked as `document` in the tests).
    expect(opened[0]!.path).toBe('document/SQLite/nexusplayer.db');
  });

  it('reads and writes with parameters one by one or as a list', async () => {
    const db = await driver.openDatabaseAsync('t.db');
    await db.execAsync('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, score REAL)');
    expect(await db.runAsync('INSERT INTO t (name, score) VALUES (?, ?)', 'A "b" é', 1.5)).toEqual({ changes: 1, lastInsertRowId: 0 });
    await db.runAsync('INSERT INTO t (name, score) VALUES (?, ?)', [null, 2]);
    expect(await db.getAllAsync('SELECT name, score FROM t ORDER BY id')).toEqual([{ name: 'A "b" é', score: 1.5 }, { name: null, score: 2 }]);
    expect(await db.getFirstAsync('SELECT id FROM t WHERE score > ?', [1.6])).toEqual({ id: 2 });
    expect(await db.getFirstAsync('SELECT id FROM t WHERE score > ?', 9)).toBeNull();
    expect(opened[0]!.calls).toContain('INSERT INTO t (name, score) VALUES (?, ?) [null,2]');
    const statement = await db.prepareAsync('UPDATE t SET score = ? WHERE id = ?');
    await statement.executeAsync(3, 1);
    await statement.finalizeAsync();
    await statement.finalizeAsync();
    // Prepared once, released once: the core keeps it prepared in between.
    expect(opened[0]!.calls.filter((call) => /^(prepare|finalize) UPDATE/.test(call))).toEqual(['prepare UPDATE t SET score = ? WHERE id = ?', 'finalize UPDATE t SET score = ? WHERE id = ?']);
    expect(await db.getFirstAsync('SELECT score FROM t WHERE id = 1')).toEqual({ score: 3 });
  });

  it('rolls a failed transaction back and reports the task error', async () => {
    const db = await driver.openDatabaseAsync('t.db');
    await db.execAsync('CREATE TABLE t (n INTEGER)');
    await expect(db.withTransactionAsync(async () => {
      await db.runAsync('INSERT INTO t VALUES (1)');
      throw new Error('task failed');
    })).rejects.toThrow('task failed');
    expect(await db.getFirstAsync('SELECT COUNT(*) AS n FROM t')).toEqual({ n: 0 });
    await db.withTransactionAsync(async () => { await db.runAsync('INSERT INTO t VALUES (2)'); });
    expect(opened[0]!.calls.filter((call) => /^(BEGIN|COMMIT|ROLLBACK)$/.test(call))).toEqual(['BEGIN', 'ROLLBACK', 'BEGIN', 'COMMIT']);
  });

  it('runs an exclusive transaction on a connection of its own, closed afterwards', async () => {
    const db = await driver.openDatabaseAsync('t.db');
    await db.execAsync('CREATE TABLE t (n INTEGER)');
    await db.withExclusiveTransactionAsync(async (connection) => {
      expect(connection).not.toBe(db);
      await connection.runAsync('INSERT INTO t VALUES (?)', 7);
    });
    expect(opened).toHaveLength(2);
    expect(opened[1]!.calls).toEqual(['BEGIN', 'INSERT INTO t VALUES (?) [7]', 'COMMIT', 'close']);
    expect(await db.getAllAsync('SELECT n FROM t')).toEqual([{ n: 7 }]);
  });
});
