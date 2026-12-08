import { NativeModules, Platform, type ViewStyle } from 'react-native';

type CastLibrary = typeof import('react-native-google-cast');

// The Cast SDK exists in phone and tablet builds only: TV builds leave its native module out
// (see app.config.js and react-native.config.js), and then nothing here loads it.
function load(): CastLibrary | null {
  if (Platform.isTV || !NativeModules.RNGCCastContext) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-google-cast') as CastLibrary;
  } catch {
    return null;
  }
}

const cast = load();

/** True where this build can send a video to a Chromecast. */
export const castSupported = cast !== null;

export type CastSession = import('react-native-google-cast').CastSession;
export type CastMediaStatus = import('react-native-google-cast').MediaStatus;
export type CastMediaLoadRequest = import('react-native-google-cast').MediaLoadRequest;

const none = () => null;
export const useCastSession: () => CastSession | null = cast ? () => cast.useCastSession() : none;
export const useCastDeviceName: () => string | null = cast
  ? () => cast.useCastDevice()?.friendlyName ?? null
  : none;
export const useCastMediaStatus: () => CastMediaStatus | null = cast ? () => cast.useMediaStatus() : none;
export const useCastStreamPosition: () => number | null = cast ? () => cast.useStreamPosition(1) : none;

/** Ends the current Cast session and stops the video on the TV. */
export function stopCasting() {
  return cast ? cast.CastContext.getSessionManager().endCurrentSession(true) : Promise.resolve();
}

/** The standard Cast icon, which opens the system list of nearby Chromecasts. Nothing where casting is unavailable. */
export function CastButton({ style, tintColor, accessibilityLabel }: { style?: ViewStyle; tintColor?: string; accessibilityLabel?: string }) {
  if (!cast) return null;
  const Button = cast.CastButton;
  return <Button style={style} tintColor={tintColor} accessibilityLabel={accessibilityLabel} />;
}

/** The library's load request for what castMedia built: the address, its type and what to show on the TV. */
export function castRequest(load: import('../services/castMedia').CastLoad): CastMediaLoadRequest {
  type StreamType = NonNullable<NonNullable<CastMediaLoadRequest['mediaInfo']>['streamType']>;
  return {
    autoplay: true,
    ...(load.startTime !== undefined ? { startTime: load.startTime } : {}),
    mediaInfo: {
      contentUrl: load.contentUrl,
      ...(load.contentType ? { contentType: load.contentType } : {}),
      streamType: load.streamType as StreamType,
      metadata: { type: 'generic', title: load.title, ...(load.subtitle ? { subtitle: load.subtitle } : {}), images: load.images },
    },
  };
}
