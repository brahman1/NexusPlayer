import { coordinateDatabaseWrites } from '../storage/databaseWrites';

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
