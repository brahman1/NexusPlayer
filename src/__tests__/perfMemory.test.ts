import { memoryCounts, perfMark, watchMemory } from '../services/perfMarkers';

const hermes = globalThis as { HermesInternal?: unknown };
let heap = 300;
beforeEach(() => {
  heap = 300;
  hermes.HermesInternal = { getInstrumentedStats: () => ({ js_heapSize: heap * 1048576, js_allocatedBytes: 180.4 * 1048576, js_externalBytes: 12 * 1048576 }) };
});
afterEach(() => { delete hermes.HermesInternal; jest.restoreAllMocks(); jest.useRealTimers(); });

it('adds the heap to import marks only', () => {
  const info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
  perfMark('catalog-ready', Date.now(), { series: 3 });
  perfMark('screen', Date.now(), { stations: 2 }, 'live');
  expect(info.mock.calls[0]![0]).toMatch(/^perf:import:catalog-ready \d+ms \{"series":3,"heapMb":300,"liveMb":180,"externalMb":12\}$/);
  expect(info.mock.calls[1]![0]).toMatch(/^perf:live:screen \d+ms \{"stations":2\}$/);
});

it('logs the heap when it moves by 16 MB, and nothing off Hermes', () => {
  jest.useFakeTimers();
  const info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
  const stop = watchMemory(1000);
  heap = 310; jest.advanceTimersByTime(1000);
  heap = 330; jest.advanceTimersByTime(1000);
  heap = 320; jest.advanceTimersByTime(1000);
  stop();
  heap = 500; jest.advanceTimersByTime(5000);
  expect(info.mock.calls.map(call => JSON.parse(String(call[0]).split(' ')[2]!).heapMb)).toEqual([300, 330]);
  delete hermes.HermesInternal;
  expect(memoryCounts()).toBeUndefined();
});
