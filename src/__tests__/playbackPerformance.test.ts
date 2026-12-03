import { PlaybackLaunchTrace } from '../services/playbackPerformance';

it.each([['engine-ready', 'first-progress'], ['first-progress', 'engine-ready']] as const)('waits for both readiness and progress (%s first)', (first, second) => {
  const trace = new PlaybackLaunchTrace('episode');
  const report = jest.spyOn(trace, 'report').mockImplementation(() => {});
  trace.mark(first);
  expect(trace.reportWhenReady()).toBe(false);
  expect(report).not.toHaveBeenCalled();
  trace.mark(second);
  expect(trace.reportWhenReady()).toBe(true);
  expect(report).toHaveBeenCalledTimes(1);
  expect(trace.summary().stagesMs).toHaveProperty('engine-ready');
  expect(trace.summary().stagesMs).toHaveProperty('first-progress');
});
