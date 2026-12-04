import { coordinateDatabaseWrites, WRITE_CONNECTION_PRAGMAS } from '../storage/databaseWrites';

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
