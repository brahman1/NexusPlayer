import { forwardRef, useEffect, useImperativeHandle } from 'react';

/** No LibVLC in a browser: the view reports a failure at once, so the player moves on to the HTML5 video. */
export type MediaTrack = { id: number; name: string };
export type Tracks = { audio?: MediaTrack[]; video?: MediaTrack[]; subtitle?: MediaTrack[] };
export type LibVlcPlayerViewRef = Record<string, (...args: never[]) => unknown>;

export const LibVlcPlayerView = forwardRef<LibVlcPlayerViewRef, { onEncounteredError?: (event: { error: string }) => void }>(function LibVlcPlayerView({ onEncounteredError }, ref) {
  useImperativeHandle(ref, () => ({}), []);
  useEffect(() => { onEncounteredError?.({ error: 'LibVLC is not available in a browser' }); }, [onEncounteredError]);
  return null;
});
