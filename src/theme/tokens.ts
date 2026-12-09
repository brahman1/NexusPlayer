// « Salle obscure » (v2) : a deep black room where artwork carries the colour. The interface stays neutral:
// surfaces stand apart by tone (no borders), one rare amber accent, red only for the live dot.
// Pure TypeScript values, shared by every screen size (TV, tablet, phone).
export const colors = {
  background: '#08090C',
  // Three surface levels, each a step lighter. Cards and panels use tone, not outlines.
  surface: '#12151C',
  surfaceRaised: '#1A1E27',
  surfaceHigh: '#242A35',
  // A hairline for the rare places that need a separator; never around cards.
  border: '#232833',
  text: '#EEF0F4',
  textMuted: '#9AA3B5',
  textSubtle: '#6B7385',
  // Amber: the one primary action, the active tab, progress. Not chips, not borders.
  accent: '#FFB23E',
  accentStrong: '#FFC56B',
  accentDeep: '#8A5E1C',
  accentSurface: '#3A2A12',
  // Text and icons drawn on amber.
  onAccent: '#08090C',
  // Active chips and segments: light on grey, so amber stays rare.
  selected: '#EEF0F4',
  onSelected: '#08090C',
  // Only the live dot and the guide's now line.
  live: '#FF4D5E',
  success: '#3DD68C',
  warning: '#FFB454',
  danger: '#FF647C',
  dangerSurface: '#351720',
  focus: '#EEF0F4',
  // Behind video: true black.
  video: '#000000',
  // Kept for existing callers: the standard veil over artwork.
  scrim: 'rgba(8,9,12,0.92)',
} as const;

// Every translucent colour the app draws, by role. Components never write rgba() themselves.
export const overlays = {
  // Veils in the background colour, over artwork and behind panels.
  clear: 'rgba(8,9,12,0)',
  scrimFaint: 'rgba(8,9,12,0.18)',
  scrimSoft: 'rgba(8,9,12,0.55)',
  scrimMedium: 'rgba(8,9,12,0.8)',
  scrim: 'rgba(8,9,12,0.92)',
  scrimStrong: 'rgba(8,9,12,0.96)',
  // Black veils over video and behind dialogs.
  shadow: 'rgba(0,0,0,0.25)',
  videoSoft: 'rgba(0,0,0,0.55)',
  video: 'rgba(0,0,0,0.75)',
  videoStrong: 'rgba(0,0,0,0.9)',
  // Light glass on video and artwork: tracks, round buttons.
  glassFaint: 'rgba(255,255,255,0.06)',
  glass: 'rgba(255,255,255,0.16)',
  glassStrong: 'rgba(255,255,255,0.28)',
  // Accent and live halos.
  accentClear: 'rgba(255,178,62,0)',
  accentGlow: 'rgba(255,178,62,0.14)',
  accentHalo: 'rgba(255,178,62,0.45)',
  liveGlow: 'rgba(255,77,94,0.16)',
} as const;

export const gradients = {
  // Behind text on artwork: from the left edge, and from the bottom.
  veilLeft: [colors.background, 'rgba(8,9,12,0.85)', overlays.clear] as const,
  veilBottom: [overlays.clear, colors.background] as const,
  // Placeholder when a title has no artwork.
  artwork: [colors.surfaceHigh, colors.surface] as const,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const;

export const radii = {
  xs: 3,
  sm: 6,
  md: 12,
  lg: 20,
  pill: 999,
} as const;

// In dp. TV sizes are read at three metres on a 960×540 dp grid: the smallest is 12 dp (24 px in 1080p).
export const typography = {
  tv: { display: 40, pageTitle: 28, sectionTitle: 20, cardTitle: 16, body: 16, label: 14, meta: 13, badge: 12 },
  // Phone: a tight scale (page 22, section 18, body 15, meta 12) so content starts high on the screen.
  mobile: { display: 30, pageTitle: 22, sectionTitle: 18, cardTitle: 15, body: 15, label: 14, meta: 12, badge: 11 },
} as const;

export const layout = {
  phoneGutter: 16,
  tabletGutter: 28,
  // Google TV overscan-safe margins.
  tvSafeArea: 48,
  tvSafeAreaVertical: 27,
  tvSidebarCollapsed: 72,
  tvSidebarExpanded: 240,
  touchTarget: 48,
  tvTargetHeight: 56,
  // Card widths for 3, 4 and 5 cards per TV row.
  tvCard: { large: 268, medium: 196, small: 124 },
} as const;

export const motion = {
  focus: 160,
  panel: 200,
  screen: 240,
  focusScale: 1.06,
  // cubic-bezier(0.2, 0, 0, 1): quick start, soft landing.
  easing: [0.2, 0, 0, 1] as const,
} as const;
