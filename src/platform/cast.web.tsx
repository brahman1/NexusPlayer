import type { ViewStyle } from 'react-native';

// Browsers and the Samsung or LG TV apps have no Cast sender: the device is the screen.
export const castSupported = false;
export type CastSession = { client: unknown };
export type CastMediaStatus = never;
export type CastMediaLoadRequest = never;
export const useCastSession = (): CastSession | null => null;
export const useCastDeviceName = (): string | null => null;
export const useCastMediaStatus = (): CastMediaStatus | null => null;
export const useCastStreamPosition = (): number | null => null;
export const stopCasting = () => Promise.resolve();
export function CastButton(_props: { style?: ViewStyle; tintColor?: string; accessibilityLabel?: string }) { return null; }
export const castRequest = (load: import('../services/castMedia').CastLoad) => load;
