import { Platform } from 'react-native';

/**
 * Films and series after the channels, by device:
 * - Samsung and LG (the web build): loaded right after the channels, no question (no background work there);
 * - a TV box: « now » is advised, it stays plugged in and is watched now;
 * - a phone or a tablet: « tonight » is advised, to spare battery and data.
 */
export function mediaAdvice(platform: { OS: string; isTV?: boolean } = Platform) {
  if (platform.OS === 'web') return { ask: false, advised: 'now' as const };
  return { ask: true, advised: platform.isTV ? 'now' as const : 'tonight' as const };
}

/** The hour films and series chosen « tonight » start from, local time. */
export const NIGHT_HOUR = 3;

/** The first 3 a.m. after `from` (local time): « tonight » loads from then on. */
export function nightStartAfter(from: number) {
  const start = new Date(from);
  start.setHours(NIGHT_HOUR, 0, 0, 0);
  if (start.getTime() <= from) start.setDate(start.getDate() + 1);
  return start.getTime();
}
