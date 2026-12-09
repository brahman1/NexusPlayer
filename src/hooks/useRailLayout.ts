import { useScreenSize } from '../theme/screen';

/** Wide enough for the side rail: every TV, and tablets in landscape. Phones keep the bottom tabs. */
export function useRailLayout() {
  return useScreenSize().windowClass === 'expanded';
}
