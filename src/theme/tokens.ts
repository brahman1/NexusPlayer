// « Ambre cinéma » : a graphite night background, one amber accent, red only for what is live.
// Pure TypeScript values, shared by every screen size (TV, tablet, phone).
export const colors = {
  background: '#0B0D12',
  surface: '#151922',
  surfaceRaised: '#1E2330',
  border: '#2A3040',
  text: '#EEF0F4',
  textMuted: '#9AA3B5',
  // Amber: focus glow, progress, primary actions, selection.
  accent: '#FFB23E',
  accentStrong: '#FFC56B',
  accentDeep: '#8A5E1C',
  accentSurface: '#3A2A12',
  // Text and icons drawn on amber.
  onAccent: '#0B0D12',
  // Only the EN DIRECT badge and the guide's now line.
  live: '#FF4D5E',
  success: '#3DD68C',
  warning: '#FFB454',
  danger: '#FF647C',
  focus: '#EEF0F4',
  // Veils over artwork, from opaque to clear.
  scrim: 'rgba(11,13,18,0.92)',
} as const;

export const gradients = {
  // Behind text on artwork: from the left edge, and from the bottom.
  veilLeft: ['#0B0D12', 'rgba(11,13,18,0.85)', 'rgba(11,13,18,0)'] as const,
  veilBottom: ['rgba(11,13,18,0)', '#0B0D12'] as const,
  // Placeholder when a title has no artwork.
  artwork: ['#232A38', '#151922'] as const,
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
  sm: 6,
  md: 12,
  lg: 20,
  pill: 999,
} as const;

// In dp. TV sizes are read at three metres on a 960×540 dp grid: the smallest is 12 dp (24 px in 1080p).
export const typography = {
  tv: { display: 40, pageTitle: 28, sectionTitle: 20, cardTitle: 16, body: 16, label: 14, meta: 13, badge: 12 },
  mobile: { display: 32, pageTitle: 24, sectionTitle: 18, cardTitle: 16, body: 16, label: 14, meta: 12, badge: 11 },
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
