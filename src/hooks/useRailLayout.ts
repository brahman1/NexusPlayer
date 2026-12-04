import { Platform, useWindowDimensions } from 'react-native';

/** Wide enough for the side rail: every TV, and tablets in landscape. Phones keep the bottom tabs. */
export const RAIL_MIN_WIDTH = 900;

export function useRailLayout() {
  const { width } = useWindowDimensions();
  return Platform.isTV || width >= RAIL_MIN_WIDTH;
}
