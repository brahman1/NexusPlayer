import { latestOnly } from '../utils/latestOnly';

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

describe('latestOnly', () => {
  it('runs the running call and the newest waiting one, never the ones in between', async () => {
    const started: string[] = [];
    const pending = new Map<string, ReturnType<typeof deferred<string>>>();
    const search = latestOnly((query: string) => {
      started.push(query);
      const call = deferred<string>();
      pending.set(query, call);
      return call.promise;
    });
    const f = search('f'), fo = search('fo'), foo = search('foo'), foot = search('foot');
    expect(started).toEqual(['f']);
    await expect(fo).resolves.toBeUndefined();
    await expect(foo).resolves.toBeUndefined();

    pending.get('f')!.resolve('results f');
    await expect(f).resolves.toBe('results f');
    expect(started).toEqual(['f', 'foot']);
    pending.get('foot')!.resolve('results foot');
    await expect(foot).resolves.toBe('results foot');
  });

  it('reports a failure to its caller and keeps serving later calls', async () => {
    let fail = true;
    const read = latestOnly(async (value: number) => { if (fail) throw new Error('locked'); return value * 2; });
    await expect(read(1)).rejects.toThrow('locked');
    fail = false;
    await expect(read(2)).resolves.toBe(4);
  });
});
