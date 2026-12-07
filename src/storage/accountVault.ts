import { deleteSecret, readSecret, saveSecret } from '../platform/secureStore';
import { z } from 'zod';

import type { AccountSession, DeviceIdentity } from '../types/account';
import { createId } from '../utils/ids';

const DEVICE_KEY = 'nexusplayer.account.device.v1';
const SESSION_KEY = 'nexusplayer.account.session.v1';

const deviceSchema = z.object({ createdAt: z.string(), installationId: z.string().min(12) });
const sessionSchema = z.object({ accessToken: z.string().min(1), expiresAt: z.string(), userId: z.string().min(1) });

export async function getOrCreateDeviceIdentity(): Promise<DeviceIdentity> {
  const stored = await readSecret(DEVICE_KEY);
  if (stored) {
    try { const parsed = deviceSchema.safeParse(JSON.parse(stored)); if (parsed.success) return parsed.data; }
    catch { /* A damaged identity can be regenerated without touching catalogs. */ }
  }
  const identity: DeviceIdentity = { createdAt: new Date().toISOString(), installationId: createId('device') };
  await saveSecret(DEVICE_KEY, JSON.stringify(identity), { deviceOnly: true });
  return identity;
}

export async function loadAccountSession(): Promise<AccountSession | null> {
  const stored = await readSecret(SESSION_KEY);
  if (!stored) return null;
  try {
    const parsed = sessionSchema.safeParse(JSON.parse(stored));
    return parsed.success && Date.parse(parsed.data.expiresAt) > Date.now() ? parsed.data : null;
  } catch { return null; }
}

export async function saveAccountSession(session: AccountSession) {
  const value = sessionSchema.parse(session);
  await saveSecret(SESSION_KEY, JSON.stringify(value), { deviceOnly: true });
}

export async function clearAccountSession() {
  await deleteSecret(SESSION_KEY);
}
