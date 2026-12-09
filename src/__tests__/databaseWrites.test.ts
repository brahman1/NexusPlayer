import { coordinateDatabaseWrites, enqueueDatabaseWrite, waitingDatabaseWrites, WRITE_CONNECTION_PRAGMAS } from '../storage/databaseWrites';

it('queues UI writes behind a transaction while allowing reads and transaction-local writes',async()=>{
  const events:string[]=[];
  let finish!:()=>void;
  const gate=new Promise<void>(resolve=>{finish=resolve;});
  const tx={runAsync:jest.fn(async()=>{events.push('tx-write');})};
  const raw={
    withExclusiveTransactionAsync:jest.fn(async(task:(tx:unknown)=>Promise<void>)=>{events.push('begin');await task(tx);events.push('commit');}),
    runAsync:jest.fn(async()=>{events.push('ui-write');return 1;}),
    getFirstAsync:jest.fn(async()=>{events.push('read');return 2;}),
  };
  const db=coordinateDatabaseWrites(raw as never);
  const first=db.withExclusiveTransactionAsync(async tx=>{await tx.runAsync('insert');await gate;});
  const second=db.runAsync('update');
  await db.getFirstAsync('select');
  await Promise.resolve();
  expect(raw.runAsync).not.toHaveBeenCalled();
  finish();await Promise.all([first,second]);
  expect(events.indexOf('read')).toBeLessThan(events.indexOf('commit'));
  expect(events.indexOf('tx-write')).toBeLessThan(events.indexOf('commit'));
  expect(events.indexOf('commit')).toBeLessThan(events.indexOf('ui-write'));
});

it('shares the queue across connections and continues after a rejected writer',async()=>{
  const events:string[]=[];
  const a=coordinateDatabaseWrites({runAsync:async()=>{events.push('failed');throw Error('rollback');}} as never);
  const b=coordinateDatabaseWrites({runAsync:async()=>{events.push('next');return 1;}} as never);
  const first=a.runAsync('bad');const second=b.runAsync('good');
  await expect(first).rejects.toThrow('rollback');await expect(second).resolves.toBe(1);
  expect(events).toEqual(['failed','next']);
});

it('runs exclusive transactions on their own connection with foreign keys on, and closes it even after a failure',async()=>{
  const events:string[]=[];
  const open=jest.fn(async()=>({
    execAsync:async(sql:string)=>{events.push(sql);},
    withTransactionAsync:async(task:()=>Promise<void>)=>{events.push('BEGIN');try{await task();events.push('COMMIT');}catch(error){events.push('ROLLBACK');throw error;}},
    closeAsync:async()=>{events.push('close');},
  }));
  const db=coordinateDatabaseWrites({} as never,open as never);
  await db.withExclusiveTransactionAsync(async()=>{events.push('task');});
  await expect(db.withExclusiveTransactionAsync(async()=>{throw Error('failed');})).rejects.toThrow('failed');
  expect(open).toHaveBeenCalledTimes(2);
  expect(events).toEqual([WRITE_CONNECTION_PRAGMAS,'BEGIN','task','COMMIT','close',WRITE_CONNECTION_PRAGMAS,'BEGIN','ROLLBACK','close']);
});

it('waits for another connection to release its write lock instead of failing at once', async () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { mkdtempSync, rmSync } = require('node:fs') as { mkdtempSync(prefix: string): string; rmSync(path: string, options: { recursive: boolean; force: boolean }): void };
  const { tmpdir } = require('node:os') as { tmpdir(): string };
  const { join } = require('node:path') as { join(...parts: string[]): string };
  type Child = { stdout: { on(event: 'data', listener: (chunk: { toString(): string }) => void): void }; on(event: 'exit', listener: () => void): void };
  const { spawn } = require('node:child_process') as { spawn(command: string, args: string[], options: { stdio: string[] }): Child };
  const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => { exec(sql: string): void; close(): void; prepare(sql: string): { get(): unknown } } };
  /* eslint-enable @typescript-eslint/no-require-imports */
  const directory = mkdtempSync(join(tmpdir(), 'nexus-lock-'));
  const file = join(directory, 'nexus.db');
  const setup = new DatabaseSync(file);
  setup.exec('PRAGMA journal_mode = WAL; CREATE TABLE t (v TEXT);');
  setup.close();
  // Another connection, in another process, holds the write lock for 400 ms: a batch of the catalog.
  const holder = spawn(process.execPath, ['-e', `
    const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
    db.exec("BEGIN IMMEDIATE; INSERT INTO t VALUES ('batch');");
    console.log('locked');
    setTimeout(() => { db.exec('COMMIT'); db.close(); }, 400);`, file], { stdio: ['ignore', 'pipe', 'ignore'] });
  const exited = new Promise<void>((resolve) => holder.on('exit', () => resolve()));
  await new Promise<void>((resolve) => holder.stdout.on('data', (chunk) => { if (chunk.toString().includes('locked')) resolve(); }));
  try {
    const bare = new DatabaseSync(file);
    expect(() => bare.exec("INSERT INTO t VALUES ('ui')")).toThrow(/database is locked/);
    bare.close();
    const app = new DatabaseSync(file);
    app.exec(WRITE_CONNECTION_PRAGMAS);
    expect(app.prepare('PRAGMA busy_timeout').get()).toEqual({ timeout: 5000 });
    app.exec("INSERT INTO t VALUES ('ui')");
    expect(app.prepare("SELECT GROUP_CONCAT(v) AS values_ FROM (SELECT v FROM t ORDER BY rowid)").get()).toEqual({ values_: 'batch,ui' });
    app.close();
  } finally {
    await exited;
    rmSync(directory, { recursive: true, force: true });
  }
});

it('tries a single write again when it meets « database is locked », and gives up on other errors', async () => {
  const locked = Object.assign(new Error("Call to function 'NativeStatement.finalizeAsync' has been rejected."), { cause: new Error('Error code : database is locked') });
  const runAsync = jest.fn().mockRejectedValueOnce(locked).mockRejectedValueOnce(locked).mockResolvedValue({ changes: 1 });
  const db = coordinateDatabaseWrites({ runAsync } as never);
  await expect(db.runAsync('INSERT INTO watch_progress VALUES (1)')).resolves.toEqual({ changes: 1 });
  expect(runAsync).toHaveBeenCalledTimes(3);
  // Another error is not hidden, and a lock that lasts is reported after the last try.
  const broken = coordinateDatabaseWrites({ runAsync: jest.fn().mockRejectedValue(new Error('no such table: t')) } as never);
  await expect(broken.runAsync('INSERT INTO t VALUES (1)')).rejects.toThrow('no such table');
  const stuck = jest.fn().mockRejectedValue(locked);
  await expect(coordinateDatabaseWrites({ runAsync: stuck } as never).runAsync('INSERT')).rejects.toBe(locked);
  expect(stuck).toHaveBeenCalledTimes(4);
});

it('counts the writes waiting behind the one running', async () => {
  let finish!: () => void;
  const running = enqueueDatabaseWrite(() => new Promise<void>(resolve => { finish = resolve; }));
  await Promise.resolve();
  expect(waitingDatabaseWrites()).toBe(0);
  const queued = [enqueueDatabaseWrite(async () => 1), enqueueDatabaseWrite(async () => { throw new Error('refused'); })];
  expect(waitingDatabaseWrites()).toBe(2);
  finish();
  await running;
  await expect(queued[0]).resolves.toBe(1);
  await expect(queued[1]).rejects.toThrow('refused');
  expect(waitingDatabaseWrites()).toBe(0);
});
