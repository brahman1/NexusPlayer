import { configuredSubscriptionClient, SubscriptionClient } from '../services/subscriptionClient';
import { getOrCreateDeviceIdentity, loadAccountSession } from '../storage/accountVault';

jest.mock('../storage/accountVault', () => ({ getOrCreateDeviceIdentity: jest.fn(), loadAccountSession: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(loadAccountSession).mockResolvedValue({ accessToken: 'secret-token', expiresAt: '2030-01-01T00:00:00.000Z', userId: 'user' });
});

it('keeps unconfigured commercial features out of the local production edition', () => {
  const previousEdition = process.env.EXPO_PUBLIC_RELEASE_EDITION;
  const previousUrl = process.env.EXPO_PUBLIC_NEXUS_API_URL;
  try {
    process.env.EXPO_PUBLIC_RELEASE_EDITION = 'local';
    process.env.EXPO_PUBLIC_NEXUS_API_URL = 'https://example.test';
    expect(configuredSubscriptionClient()).toBeNull();
  } finally {
    if (previousEdition === undefined) delete process.env.EXPO_PUBLIC_RELEASE_EDITION; else process.env.EXPO_PUBLIC_RELEASE_EDITION = previousEdition;
    if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_NEXUS_API_URL; else process.env.EXPO_PUBLIC_NEXUS_API_URL = previousUrl;
  }
});

it('registers a generated installation id and never sends a MAC address', async () => {
  jest.mocked(getOrCreateDeviceIdentity).mockResolvedValue({ createdAt: '2026-01-01T00:00:00.000Z', installationId: 'device_123456789' });
  const fetcher = jest.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'one', installationId: 'device_123456789', label: 'Salon', platform: 'ios', lastSeenAt: '2026-01-01T00:00:00Z' }), { status: 200 }));
  const client = new SubscriptionClient('https://api.example.test/', fetcher);
  await client.registerCurrentDevice('Salon');
  const [, init] = fetcher.mock.calls[0]!;
  expect(init.body).toContain('device_123456789');
  expect(init.body).not.toMatch(/mac/i);
  expect(init.headers.Authorization).toBe('Bearer secret-token');
});

it.each(['http://api.example.test', 'https://user:password@api.example.test', 'https://api.example.test?token=secret', 'not a URL'])('never transmits a session to an unsafe endpoint: %s', async (base) => {
  const fetcher = jest.fn();
  await expect(new SubscriptionClient(base, fetcher).entitlement()).rejects.toThrow(/invalide|Invalid/);
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  '<html>Maintenance</html>',
  JSON.stringify({ active: true, expiresAt: null, maxDevices: -1, plan: 'family', provider: 'manual' }),
  JSON.stringify({ active: true, expiresAt: 'invalid', maxDevices: 6, plan: 'family', provider: 'manual' }),
  JSON.stringify({ active: true, expiresAt: null, maxDevices: 6, maxConcurrentStreams: 0, plan: 'family', provider: 'manual' }),
])('rejects malformed or unsafe entitlement responses without showing their body', async (payload) => {
  const client = new SubscriptionClient('https://api.example.test', jest.fn().mockResolvedValue(new Response(payload)));
  await expect(client.entitlement()).rejects.toThrow('Réponse du service de compte invalide');
});

it('bounds pending transport, aborts it, and clears the deadline', async () => {
  jest.useFakeTimers();
  try {
    const fetcher = jest.fn<Promise<Response>, [input: RequestInfo | URL, init?: RequestInit]>(() => new Promise<Response>(() => {}));
    const operation = new SubscriptionClient('https://api.example.test', fetcher).devices();
    const check = expect(operation).rejects.toThrow(/dépassé|timed out/);
    await jest.advanceTimersByTimeAsync(15_000);
    await check;
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});

it('bounds response size and never leaks a backend error body', async () => {
  const fetcher = jest.fn().mockResolvedValueOnce(new Response('x'.repeat(512 * 1024 + 1))).mockResolvedValueOnce(new Response('password=hidden', { status: 500 }));
  const client = new SubscriptionClient('https://api.example.test', fetcher);
  await expect(client.devices()).rejects.toThrow('Réponse du service de compte invalide');
  await expect(client.devices()).rejects.toThrow('momentanément indisponible');
});

it('supports empty successful removal and URL-encodes the device id', async () => {
  const fetcher = jest.fn().mockResolvedValue(new Response(null, { status: 204 }));
  await expect(new SubscriptionClient('https://api.example.test', fetcher).removeDevice('one/two')).resolves.toBeUndefined();
  expect(fetcher.mock.calls[0]?.[0]).toBe('https://api.example.test/v1/devices/one%2Ftwo');
});

it('requires a signed-in account before contacting the backend', async () => {
  jest.mocked(loadAccountSession).mockResolvedValue(null);
  const fetcher = jest.fn();
  await expect(new SubscriptionClient('https://api.example.test', fetcher).entitlement()).rejects.toThrow('Connexion');
  expect(fetcher).not.toHaveBeenCalled();
});
