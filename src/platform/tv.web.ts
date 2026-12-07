import { createElement, useEffect, useRef, type ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

/** What a remote key means, as React Native names it on a TV. */
export type RemoteEvent = { eventType: string; eventKeyAction?: 0 | 1 };

/**
 * Remote keys of Samsung (Tizen) and LG (webOS) TVs, and of a keyboard. Tizen reports the media keys
 * only once the app registers them (`registerRemoteKeys`).
 */
const KEYS: Record<string, string> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'select',
  MediaPlayPause: 'playPause', MediaPlay: 'play', MediaPause: 'pause', MediaFastForward: 'fastForward', MediaRewind: 'rewind',
  ChannelUp: 'channelUp', ChannelDown: 'channelDown', PageUp: 'channelUp', PageDown: 'channelDown',
};
const CODES: Record<number, string> = {
  10252: 'playPause', 415: 'play', 19: 'pause', 417: 'fastForward', 412: 'rewind', 427: 'channelUp', 428: 'channelDown',
  33: 'channelUp', 34: 'channelDown',
};
/** Back: Escape on a keyboard, 10009 on Tizen, 461 on webOS. */
export const isBackKey = (event: Pick<KeyboardEvent, 'key' | 'keyCode'>) => event.key === 'Escape' || event.key === 'GoBack' || event.key === 'XF86Back' || event.keyCode === 10009 || event.keyCode === 461;

export function remoteEventOf(event: Pick<KeyboardEvent, 'key' | 'keyCode' | 'type'>): RemoteEvent | null {
  const eventType = KEYS[event.key] ?? CODES[event.keyCode];
  return eventType ? { eventType, eventKeyAction: event.type === 'keyup' ? 1 : 0 } : null;
}

/** Calls `handler` on each remote key: once when pressed (`eventKeyAction` 0), once when released (1). */
export function useTVEventHandler(handler: (event: RemoteEvent) => void) {
  const latest = useRef(handler);
  useEffect(() => { latest.current = handler; });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => { const remote = remoteEventOf(event); if (remote) latest.current(remote); };
    window.addEventListener('keydown', listener);
    window.addEventListener('keyup', listener);
    return () => { window.removeEventListener('keydown', listener); window.removeEventListener('keyup', listener); };
  }, []);
}

type FocusGuideProps = ViewProps & { children?: ReactNode; autoFocus?: boolean; trapFocusUp?: boolean; trapFocusDown?: boolean; trapFocusLeft?: boolean; trapFocusRight?: boolean; destinations?: unknown[] };

/** A group of focusable views: the browser moves the focus itself, so the group is a plain view. */
export function TVFocusGuideView({ autoFocus: _autoFocus, trapFocusUp: _up, trapFocusDown: _down, trapFocusLeft: _left, trapFocusRight: _right, destinations: _destinations, ...props }: FocusGuideProps) {
  return createElement(View, props);
}

/** Tizen sends the media and channel keys only to an app that asks for them. */
export function registerRemoteKeys() {
  const tizen = (globalThis as { tizen?: { tvinputdevice?: { registerKey(name: string): void } } }).tizen;
  for (const name of ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaFastForward', 'MediaRewind', 'ChannelUp', 'ChannelDown']) {
    try { tizen?.tvinputdevice?.registerKey(name); } catch { /* A key this TV does not have. */ }
  }
}
