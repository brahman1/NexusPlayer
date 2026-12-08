import { useScreenSize, breakpoints } from '../theme/screen';

/** Wide enough for the side rail: every TV, and tablets in landscape. Phones keep the bottom tabs. */
export const RAIL_MIN_WIDTH = breakpoints.expanded;

export function useRailLayout() {
  return useScreenSize().windowClass === 'expanded';
}
