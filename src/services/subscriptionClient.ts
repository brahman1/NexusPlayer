import { Platform } from 'react-native';
import { z } from 'zod';

import { getOrCreateDeviceIdentity, loadAccountSession } from '../storage/accountVault';
import type { RegisteredDevice, SubscriptionEntitlement } from '../types/account';
import { translate } from '../i18n';
import { withHttpResponse } from './httpRequest';
import { readResponseTextProgressively } from './progressiveText';

type Fetcher = typeof fetch;
const date = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const deviceSchema = z.object({ id: z.string().min(1), installationId: z.string().min(1), label: z.string().min(1), lastSeenAt: date, platform: z.string().min(1) });
const entitlementSchema = z.object({ active: z.boolean(), expiresAt: date.nullable(), maxDevices: z.number().int().min(1).max(100), maxConcurrentStreams: z.number().int().min(1).max(100).optional(), plan: z.string().nullable(), provider: z.enum(['app-store', 'play-store', 'manual']).nullable() });

function secureBaseUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    return url.toString().replace(/\/$/, '');
  } catch { return null; }
}

export class SubscriptionClient {
  constructor(private readonly baseUrl: string, private readonly fetcher: Fetcher = fetch) {}

  private async request<T>(path: string, schema: z.ZodType<T>, init?: { method?: string; body?: string; signal?: AbortSignal }): Promise<T> {
    const base = secureBaseUrl(this.baseUrl);
    if (!base) throw new Error(translate('Adresse sécurisée du service de compte invalide.', 'Invalid secure account service address.'));
    const session = await loadAccountSession();
    if (!session) throw new Error(translate('Connexion au compte requise.', 'Account sign-in required.'));
    return withHttpResponse(`${base}${path}`, async (response) => {
      if (response.status === 401) throw new Error(translate('La session a expiré. Reconnectez-vous.', 'The session has expired. Sign in again.'));
      if (!response.ok) throw new Error(translate('Le service d’abonnement est momentanément indisponible.', 'The subscription service is temporarily unavailable.'));
      if (response.status === 204) return schema.parse(undefined);
      try {
        const payload: unknown = JSON.parse(await readResponseTextProgressively(response, 512 * 1024));
        return schema.parse(payload);
      } catch {
        throw new Error(translate('Réponse du service de compte invalide. Réessayez.', 'Invalid account service response. Try again.'));
      }
    }, {
      ...init,
      fetcher: this.fetcher,
      timeoutMs: 15_000,
      headers: { Accept: 'application/json', Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
    });
  }

  async registerCurrentDevice(label: string, signal?: AbortSignal): Promise<RegisteredDevice> {
    const identity = await getOrCreateDeviceIdentity();
    return this.request('/v1/devices', deviceSchema, {
      body: JSON.stringify({ installationId: identity.installationId, label, platform: Platform.OS }),
      method: 'POST',
      signal,
    });
  }

  entitlement(signal?: AbortSignal): Promise<SubscriptionEntitlement> {
    return this.request('/v1/entitlement', entitlementSchema, { signal });
  }

  devices(signal?: AbortSignal): Promise<RegisteredDevice[]> {
    return this.request('/v1/devices', z.array(deviceSchema).max(100), { signal });
  }

  removeDevice(deviceId: string, signal?: AbortSignal) {
    return this.request(`/v1/devices/${encodeURIComponent(deviceId)}`, z.void(), { method: 'DELETE', signal });
  }
}

export function configuredSubscriptionClient() {
  if (process.env.EXPO_PUBLIC_RELEASE_EDITION === 'local') return null;
  const url = process.env.EXPO_PUBLIC_NEXUS_API_URL?.trim();
  const secure = url ? secureBaseUrl(url) : null;
  return secure ? new SubscriptionClient(secure) : null;
}
