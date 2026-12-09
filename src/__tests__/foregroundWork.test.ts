import { ACTIVITY_QUIET_MS, PLAYER_START_MS, backgroundTurn, foregroundWork, noteUserActivity, viewerWaitMs } from '../services/foregroundWork';
import { playbackPresence } from '../services/playbackPresence';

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

  it('waits for the viewer: a moment after each touch, and the first seconds of a player', () => {
    const now = Date.now();
    noteUserActivity(now);
    expect(viewerWaitMs(now + 500)).toBe(ACTIVITY_QUIET_MS - 500);
    expect(viewerWaitMs(now + ACTIVITY_QUIET_MS)).toBe(0);
    const close = playbackPresence.begin();
    const opened = playbackPresence.openedAt();
    expect(viewerWaitMs(opened + 1_000)).toBe(PLAYER_START_MS - 1_000);
    expect(viewerWaitMs(opened + PLAYER_START_MS)).toBe(0);
    close();
    expect(viewerWaitMs(opened + ACTIVITY_QUIET_MS)).toBe(0);
  });
});
