import { withPreparedStatements } from '../storage/preparedStatements';

it('releases earlier statements when preparing a later query fails', async () => {
  const failure = new Error('prepare failed');
  const close = jest.fn().mockRejectedValue(new Error('close failed'));
  const db = {prepareAsync:jest.fn().mockResolvedValueOnce({finalizeAsync:close}).mockRejectedValueOnce(failure)};
  const task = jest.fn();
  await expect(withPreparedStatements(db as never,['one','two'],task)).rejects.toBe(failure);
  expect(close).toHaveBeenCalledTimes(1);
  expect(task).not.toHaveBeenCalled();
});

it('reports cleanup failure after success but still closes the remaining statements', async () => {
  const failure = new Error('close failed');
  const statements = [{finalizeAsync:jest.fn().mockRejectedValue(failure)}, {finalizeAsync:jest.fn().mockResolvedValue(undefined)}];
  const db = {prepareAsync:jest.fn().mockResolvedValueOnce(statements[0]).mockResolvedValueOnce(statements[1])};
  await expect(withPreparedStatements(db as never,['one','two'],async()=>42)).rejects.toBe(failure);
  expect(statements[1]!.finalizeAsync).toHaveBeenCalledTimes(1);
});
