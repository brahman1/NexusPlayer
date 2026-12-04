import { backgroundTurn, foregroundWork } from '../services/foregroundWork';

describe('foreground work', () => {
  it('holds background turns until every foreground task ends', async () => {
    const order: string[] = [];
    let finishFirst!: () => void, finishSecond!: () => void;
    const first = foregroundWork(() => new Promise<void>((resolve) => { finishFirst = resolve; }));
    const second = foregroundWork(() => new Promise<void>((resolve) => { finishSecond = resolve; }));
    const background = backgroundTurn().then(() => order.push('background'));

    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(order).toEqual([]);
    finishFirst(); await first; order.push('first');
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(order).toEqual(['first']);
    finishSecond(); await second; order.push('second');
    await background;
    expect(order).toEqual(['first', 'second', 'background']);
  });

  it('lets background turns through when nothing runs, and after a failed task', async () => {
    await expect(backgroundTurn()).resolves.toBeUndefined();
    await expect(foregroundWork(async () => { throw new Error('read failed'); })).rejects.toThrow('read failed');
    await expect(backgroundTurn()).resolves.toBeUndefined();
  });
});
