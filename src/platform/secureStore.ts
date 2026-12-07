import * as SecureStore from 'expo-secure-store';

/**
 * Secrets (source passwords, the parental PIN, the account session) in the system's keychain or keystore.
 * `deviceOnly`: readable only on this device, once it is unlocked, and never restored on another one.
 * The TV web app has its own version in `secureStore.web.ts`.
 */
export async function readSecret(key: string): Promise<string | null> {
  return SecureStore.getItemAsync(key);
}

export async function saveSecret(key: string, value: string, options: { deviceOnly?: boolean } = {}): Promise<void> {
  await SecureStore.setItemAsync(key, value, options.deviceOnly ? { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY } : undefined);
}

export async function deleteSecret(key: string): Promise<void> {
  await SecureStore.deleteItemAsync(key);
}
