import { createContext, useContext, useRef, useState, type PropsWithChildren, type RefObject } from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';

import { spacing } from '../theme/tokens';

type Reveal = (row: View) => void;
type Scrollable = { scrollToOffset?: (params: { offset: number; animated?: boolean }) => void; scrollTo?: (params: { y: number; animated?: boolean }) => void };

const RevealContext = createContext<Reveal | null>(null);

/**
 * Scrolls a vertical list so that the row holding the remote's focus starts at the top of the
 * visible area. Android TV does not reliably scroll a vertical list to a card nested in a
 * horizontal rail (it lags a row behind), which leaves the focused card below the screen.
 *
 * Put `anchor` on an empty view at the very top of the list content, wrap the screen in
 * `RevealProvider value={reveal}`, and each `RevealRow` (and every `ContentRail`) reveals itself.
 * Phones scroll by touch, so this does nothing there.
 */
export function useFocusReveal(list: RefObject<Scrollable | null>, margin: number = spacing.sm) {
  const anchor = useRef<View>(null);
  const [reveal] = useState<Reveal | null>(() => Platform.isTV ? (row: View) => {
    const top = anchor.current;
    if (!top) return;
    // Both points are measured in the same frame, so their difference is the row's place in the
    // content whatever the current scroll is.
    top.measureInWindow((_x, anchorY) => row.measureInWindow((_rowX, rowY) => {
      const offset = Math.max(0, Math.round(rowY - anchorY - margin));
      const target = list.current;
      if (target?.scrollToOffset) target.scrollToOffset({ offset, animated: true });
      else target?.scrollTo?.({ y: offset, animated: true });
    }));
  } : null);
  return { anchor, reveal };
}

export function RevealProvider({ value, children }: PropsWithChildren<{ value: Reveal | null }>) {
  return <RevealContext.Provider value={value}>{children}</RevealContext.Provider>;
}

/** A row of a vertical list: when anything inside it takes the focus, the list scrolls to it. */
export function RevealRow({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const reveal = useContext(RevealContext);
  const ref = useRef<View>(null);
  return <View onFocus={reveal ? () => { if (ref.current) reveal(ref.current); } : undefined} ref={ref} style={style}>{children}</View>;
}
