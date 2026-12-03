import {getDatabase} from '../storage/database';
import {storeXtreamCatalog} from '../repositories/XtreamImportRepository';
jest.mock('../storage/database',()=>({getDatabase:jest.fn()}));
jest.mock('../repositories/AggregationRepository',()=>({providerPayloadSql:'INSERT payload',serializeProviderPayload:JSON.stringify}));
it('preserves the failing insert, releases all statements and uses the isolated transaction connection',async()=>{
  const original=new Error('UNIQUE constraint failed: movies.id');
  const statements=Array.from({length:6},(_,i)=>({executeAsync:i===2?jest.fn().mockRejectedValue(original):jest.fn().mockResolvedValue({}),finalizeAsync:jest.fn().mockRejectedValue(new Error('NativeStatement.finalizeAsync rejected'))}));
  let index=0;
  const transaction={getFirstAsync:jest.fn().mockResolvedValue(null),prepareAsync:jest.fn(async()=>statements[index++]),runAsync:jest.fn().mockResolvedValue({})};
  const database={withExclusiveTransactionAsync:jest.fn(async(fn:(tx:unknown)=>Promise<void>)=>fn(transaction))};
  jest.mocked(getDatabase).mockResolvedValue(database as never);
  await expect(storeXtreamCatalog('p','Test','https://example.test','fingerprint',{liveCategories:[],liveStreams:[],vodCategories:[],vodStreams:[{stream_id:1,name:'Film'}],seriesCategories:[],series:[]})).rejects.toBe(original);
  expect(database.withExclusiveTransactionAsync).toHaveBeenCalledTimes(1);
  for(const statement of statements)expect(statement.finalizeAsync).toHaveBeenCalledTimes(1);
});

it('reuses one metadata insert and preserves its execution error when closing also fails',async()=>{
  const original=new Error('database is locked');
  const statements=Array.from({length:6},(_,i)=>({executeAsync:i===4?jest.fn().mockRejectedValue(original):jest.fn().mockResolvedValue({}),finalizeAsync:jest.fn().mockRejectedValue(new Error('NativeStatement.finalizeAsync rejected'))}));
  let index=0;
  const transaction={getFirstAsync:jest.fn().mockResolvedValue(null),prepareAsync:jest.fn(async()=>statements[index++]),runAsync:jest.fn()};
  jest.mocked(getDatabase).mockResolvedValue({withExclusiveTransactionAsync:async(fn:(tx:unknown)=>Promise<void>)=>fn(transaction)} as never);
  await expect(storeXtreamCatalog('p','Test','https://example.test','fingerprint',{liveCategories:[],liveStreams:[],vodCategories:[],vodStreams:[{stream_id:1,name:'Film'}],seriesCategories:[],series:[]})).rejects.toBe(original);
  expect(transaction.runAsync).not.toHaveBeenCalled();
  for(const statement of statements)expect(statement.finalizeAsync).toHaveBeenCalledTimes(1);
});
