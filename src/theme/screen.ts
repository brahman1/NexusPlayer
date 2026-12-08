import { Platform, useWindowDimensions } from 'react-native';
import { layout, spacing } from './tokens';

/**
 * The widths, in dp, where layouts change — one scale for every screen instead of a threshold per file.
 * - narrow: a small phone held upright (under 430), where labels and cards shrink;
 * - compact: any phone held upright (under 600);
 * - medium: a phone on its side or a small tablet (600 to 899);
 * - expanded: a tablet on its side, a computer, every TV (900 and up), where the side rail shows.
 */
export const breakpoints = { narrow: 430, medium: 600, expanded: 900 } as const;

/** Under this height, a phone lies on its side: rows go side by side and tall headers shrink. */
export const SHORT_HEIGHT = 500;

export type WindowClass = 'compact' | 'medium' | 'expanded';

export type ScreenSize = {
  width: number;
  height: number;
  windowClass: WindowClass;
  /** A phone held upright. Never on a TV. */
  compact: boolean;
  /** A small phone held upright, under 430 dp. Never on a TV. */
  narrow: boolean;
  /** Wider than tall. */
  landscape: boolean;
  /** A phone on its side: little height to spare. Never on a TV. */
  shortHeight: boolean;
  /** Side margin of a page. */
  gutter: number;
};

export function windowClassOf(width: number, tv = false): WindowClass {
  if (tv || width >= breakpoints.expanded) return 'expanded';
  return width >= breakpoints.medium ? 'medium' : 'compact';
}

export function screenSizeOf(width: number, height: number, tv = Platform.isTV): ScreenSize {
  const windowClass = windowClassOf(width, tv);
  const compact = windowClass === 'compact';
  return {
    width,
    height,
    windowClass,
    compact,
    narrow: compact && width < breakpoints.narrow,
    landscape: width > height,
    shortHeight: !tv && height > 0 && height < SHORT_HEIGHT && width > height,
    gutter: tv ? spacing.xl : compact ? layout.phoneGutter : windowClass === 'medium' ? layout.tabletGutter : spacing.xl,
  };
}

/** The screen's size class, updated when the device turns or the window changes. */
export function useScreenSize(): ScreenSize {
  const { width, height } = useWindowDimensions();
  return screenSizeOf(width, height);
}

/**
 * The smallest side of something to press: 48 dp for a finger on phones and tablets (Android and
 * Apple guidance); on a TV, where the remote moves the focus, the size the layout was drawn with.
 */
export function touchTarget(tvSize: number) {
  return Platform.isTV ? tvSize : layout.touchTarget;
}
