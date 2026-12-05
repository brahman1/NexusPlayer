import { ZapBurst } from '../services/zapBurst';

const channel = (id: string) => ({ id });
let tuned: string[];
let burst: ZapBurst<{ id: string }>;
const tune = (target: { id: string }) => { tuned.push(target.id); };
const press = (id: string) => burst.press(channel(id), tune);
beforeEach(() => {
  jest.useFakeTimers();
  tuned = [];
  burst = new ZapBurst(700);
});
afterEach(() => jest.useRealTimers());

describe('zap burst', () => {
  it('tunes a single press at once, without waiting', () => {
    press('tf1');
    expect(tuned).toEqual(['tf1']);
    jest.advanceTimersByTime(700);
    expect(tuned).toEqual(['tf1']);
  });

  it('tunes the first and the last channel of a run of presses', () => {
    for (const id of ['a', 'b', 'c', 'd']) { press(id); jest.advanceTimersByTime(300); }
    expect(tuned).toEqual(['a']);
    expect(burst.target?.id).toBe('d');
    jest.advanceTimersByTime(700);
    expect(tuned).toEqual(['a', 'd']);
    expect(burst.target).toBeNull();
  });

  it('does not open the same channel twice when the run ends where it started', () => {
    press('a'); press('b'); press('a');
    jest.advanceTimersByTime(700);
    expect(tuned).toEqual(['a']);
  });

  it('starts a new run after the keys stopped', () => {
    press('a'); jest.advanceTimersByTime(800);
    press('b');
    expect(tuned).toEqual(['a', 'b']);
  });

  it('forgets a run when cancelled', () => {
    press('a'); press('b'); burst.cancel();
    jest.advanceTimersByTime(700);
    expect(tuned).toEqual(['a']);
  });
});
