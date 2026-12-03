// Timing markers readable in logcat (`adb logcat -s ReactNativeJS`): durations and counts only,
// never names, URLs or credentials.
export function perfMark(name: string, startedAt: number, counts?: Record<string, number>) {
  console.info(`perf:import:${name} ${Date.now() - startedAt}ms${counts ? ` ${JSON.stringify(counts)}` : ''}`);
}
