import { holdBackgroundWork, resetBackgroundWorkForTests, watchBackgroundWork, withBackgroundWork } from '../services/backgroundWork';
import { catalogOrganizing } from '../services/catalogOrganizing';
import { importActivity } from '../services/importActivity';

const mockStart = jest.fn((_title: string, _text: string) => true);
const mockStop = jest.fn();
jest.mock('../platform/keepAlive', () => ({ keepAlive: { available: () => true, start: (title: string, text: string) => mockStart(title, text), stop: () => mockStop() } }));

beforeEach(() => { jest.useFakeTimers(); mockStart.mockClear(); mockStop.mockClear(); resetBackgroundWorkForTests(); importActivity.set(null); catalogOrganizing.set(false); });
afterEach(() => jest.useRealTimers());

describe('work that goes on once the viewer leaves the app (Android)', () => {
  it('shows nothing for work done within a second', async () => {
    await withBackgroundWork(async () => undefined);
    jest.advanceTimersByTime(5000);
    expect(mockStart).not.toHaveBeenCalled();
    expect(mockStop).not.toHaveBeenCalled();
  });

  it('keeps the app alive until the last of several works ends', () => {
    const refresh = holdBackgroundWork();
    const classification = holdBackgroundWork();
    jest.advanceTimersByTime(1000);
    expect(mockStart).toHaveBeenCalledTimes(1);
    refresh();
    refresh();
    expect(mockStop).not.toHaveBeenCalled();
    classification();
    expect(mockStop).toHaveBeenCalledTimes(1);
  });

  it('follows an import and the classification after it, the notification saying where it stands', () => {
    const stop = watchBackgroundWork();
    importActivity.set({ stage: 'live-saving', channels: 44920, movies: 0, series: 0 });
    jest.advanceTimersByTime(1000);
    expect(mockStart).toHaveBeenLastCalledWith(expect.any(String), expect.stringMatching(/44.920/));
    catalogOrganizing.set(true);
    importActivity.set({ stage: 'done', playlistId: 'p', channels: 44920, movies: 10, series: 2 });
    expect(mockStop).not.toHaveBeenCalled();
    catalogOrganizing.set(false);
    expect(mockStop).toHaveBeenCalledTimes(1);
    stop();
  });
});
