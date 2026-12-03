import * as SecureStore from 'expo-secure-store';
import { invalidateCatalogData } from '../services/catalogInvalidation';
let unlockedUntil = 0;
let expiry: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
let retryAfter = 0;
export const catalogParental = {
  allowed: () => Date.now() < unlockedUntil,
  lock: () => { const changed = unlockedUntil > 0; unlockedUntil = 0; clearTimeout(expiry); if (changed) invalidateCatalogData(); },
  async configured() { return Boolean(await SecureStore.getItemAsync('nexus.catalog.parental.pin')); },
  async configure(pin: string) {
    if (await this.configured()) throw new Error('Parental PIN already configured');
    if (!/^\d{4,8}$/.test(pin)) throw new Error('PIN must contain 4–8 digits');
    await SecureStore.setItemAsync('nexus.catalog.parental.pin', pin);
    unlockedUntil = 0;
  },
  async unlock(pin: string) {
    if (Date.now() < retryAfter) return false;
    const expected = await SecureStore.getItemAsync('nexus.catalog.parental.pin');
    if (!expected || expected !== pin) {
      failures++; if (failures >= 5) { retryAfter = Date.now() + 60_000; failures = 0; }
      return false;
    }
    failures = 0; unlockedUntil = Date.now() + 15 * 60_000;
    clearTimeout(expiry); expiry = setTimeout(() => catalogParental.lock(), 15 * 60_000);
    invalidateCatalogData(); return true;
  },
};
