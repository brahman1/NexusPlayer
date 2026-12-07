import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * Android's foreground service (`modules/nexus-keep-alive`): the app keeps preparing the catalog once the
 * viewer leaves it. Elsewhere (iOS, Apple TV, the TV web app) there is none, and nothing happens.
 */
type KeepAliveModule = { start(title: string, text: string): boolean; stop(): void };
const native = requireOptionalNativeModule<KeepAliveModule>('NexusKeepAlive');

export const keepAlive = {
  available: () => native !== null,
  /** Shows or updates the notification. False when Android refused (asked from the background). */
  start: (title: string, text: string) => native?.start(title, text) ?? false,
  stop: () => native?.stop(),
};
