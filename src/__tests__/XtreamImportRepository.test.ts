import {getDatabase} from '../storage/database';
import {storeXtreamCatalog} from '../repositories/XtreamImportRepository';
import {insertRows} from '../storage/preparedStatements';
jest.mock('../storage/database',()=>({getDatabase:jest.fn()}));
jest.mock('../repositories/AggregationRepository',()=>({providerPayloadHead:'INSERT payload',providerPayloadConflict:'ON CONFLICT payload',serializeProviderPayload:JSON.stringify}));

const film={liveCategories:[],liveStreams:[],vodCategories:[],vodStreams:[{stream_id:1,name:'Film'}],seriesCategories:[],series:[]};
// Statements are created from their SQL so tests do not depend on preparation order.
function transactionFailing(prefix:string,error:Error){
  const statements:{sql:string;executeAsync:jest.Mock;finalizeAsync:jest.Mock}[]=[];
  const transaction={getFirstAsync:jest.fn().mockResolvedValue(null),runAsync:jest.fn().mockResolvedValue({}),
    // sqlite3_finalize repeats the step error of the failed statement; closing it must not hide the original.
    prepareAsync:jest.fn(async(sql:string)=>{const failing=sql.startsWith(prefix);const statement={sql,executeAsync:failing?jest.fn().mockRejectedValue(error):jest.fn().mockResolvedValue({}),finalizeAsync:failing?jest.fn().mockRejectedValue(new Error('NativeStatement.finalizeAsync rejected')):jest.fn().mockResolvedValue(undefined)};statements.push(statement);return statement;})};
  return {transaction,statements};
}

it('preserves the failing insert, releases all statements and uses the isolated transaction connection',async()=>{
  const original=new Error('UNIQUE constraint failed: movies.id');
  const {transaction,statements}=transactionFailing('INSERT INTO movies',original);
  const database={withExclusiveTransactionAsync:jest.fn(async(fn:(tx:unknown)=>Promise<void>)=>fn(transaction))};
  jest.mocked(getDatabase).mockResolvedValue(database as never);
  await expect(storeXtreamCatalog('p','Test','https://example.test','fingerprint',film)).rejects.toBe(original);
  expect(database.withExclusiveTransactionAsync).toHaveBeenCalledTimes(1);
  expect(statements.map(s=>s.sql.split(' VALUES')[0])).toEqual(['INSERT payload',expect.stringMatching(/^INSERT INTO movies/)]);
  for(const statement of statements)expect(statement.finalizeAsync).toHaveBeenCalledTimes(1);
});

it('preserves a metadata write error when closing also fails and stops before entity rows',async()=>{
  const original=new Error('database is locked');
  const {transaction,statements}=transactionFailing('INSERT payload',original);
  jest.mocked(getDatabase).mockResolvedValue({withExclusiveTransactionAsync:async(fn:(tx:unknown)=>Promise<void>)=>fn(transaction)} as never);
  await expect(storeXtreamCatalog('p','Test','https://example.test','fingerprint',film)).rejects.toBe(original);
  expect(statements).toHaveLength(1);
  expect(statements[0]!.finalizeAsync).toHaveBeenCalledTimes(1);
});

it('writes rows in ordered multi-row chunks with one native call per chunk',async()=>{
  const statements:{sql:string;executeAsync:jest.Mock;finalizeAsync:jest.Mock}[]=[];
  const database={prepareAsync:jest.fn(async(sql:string)=>{const statement={sql,executeAsync:jest.fn().mockResolvedValue({}),finalizeAsync:jest.fn().mockResolvedValue(undefined)};statements.push(statement);return statement;})};
  const rows=Array.from({length:2501},(_,i)=>[`id${i}`,i]);
  await insertRows(database as never,'INSERT INTO t(a,b)',rows,row=>row,'ON CONFLICT DO NOTHING',2000);
  expect(statements).toHaveLength(2);
  expect(statements[0]!.sql).toBe(`INSERT INTO t(a,b) VALUES ${Array(1000).fill('(?,?)').join(',')} ON CONFLICT DO NOTHING`);
  expect(statements[0]!.executeAsync).toHaveBeenCalledTimes(2);
  expect(statements[1]!.executeAsync).toHaveBeenCalledTimes(1);
  expect(statements[1]!.executeAsync).toHaveBeenCalledWith(...rows.slice(2000).flat());
  expect(statements[0]!.executeAsync.mock.calls[1]).toEqual(rows.slice(1000,2000).flat());
  for(const statement of statements)expect(statement.finalizeAsync).toHaveBeenCalledTimes(1);
});
