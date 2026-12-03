import { SQLiteChannelRepository } from '../repositories/SQLiteChannelRepository';
import { getDatabase } from '../storage/database';
jest.mock('../storage/database', () => ({ getDatabase: jest.fn() }));

it('updates all station variants in a single transaction using bounded SQL batches', async () => {
  const runAsync = jest.fn().mockResolvedValue(undefined);
  const withExclusiveTransactionAsync = jest.fn(async (callback: (tx: unknown) => Promise<void>) => callback({ runAsync }));
  jest.mocked(getDatabase).mockResolvedValue({ runAsync, withExclusiveTransactionAsync } as never);
  const ids = Array.from({ length: 1001 }, (_, index) => String(index));
  await new SQLiteChannelRepository().setFavorites([...ids, '0'], true);
  expect(withExclusiveTransactionAsync).toHaveBeenCalledTimes(1);
  expect(runAsync).toHaveBeenCalledTimes(3);
  expect(runAsync.mock.calls.flatMap((call) => call.slice(2))).toEqual(ids);
  expect(runAsync.mock.calls[0]?.[1]).toBe(1);
});
