import { accountBlocksPlayback, explainPlaybackError, liveFailureReason } from '../services/playerDiagnostics';
import type { SubscriptionStatus } from '../services/subscriptionStatus';

describe('diagnostic de lecture', () => {
  it.each([
    ['HTTP 403 forbidden', 'Accès au flux refusé'],
    ['HTTP 404 not found', 'Flux introuvable'],
    ['network socket failed', 'Connexion au flux impossible'],
    ['decoder unsupported codec', 'Format vidéo non compatible'],
    ['request timed out', 'Le serveur met trop de temps à répondre'],
    [undefined, 'Lecture impossible'],
  ])('traduit %s en message compréhensible', (message, expectedTitle) => {
    expect(explainPlaybackError(message).title).toBe(expectedTitle);
  });
});

describe('live channel that does not start', () => {
  const now = Date.UTC(2026, 11, 5, 12);
  const account = (changes: Partial<SubscriptionStatus>): SubscriptionStatus => ({ state: 'active', expiresAt: now + 90 * 86_400_000, maxConnections: 1, activeConnections: 0, trial: false, checkedAt: now, ...changes });

  it('blames the network when the provider cannot be reached', () => {
    expect(liveFailureReason('TF1', null, false, 3, now).title).toBe('Votre fournisseur ne répond pas');
  });

  it('says the subscription expired, with its date', () => {
    const reason = liveFailureReason('TF1', account({ state: 'expired', expiresAt: now - 2 * 86_400_000 }), true, 3, now);
    expect(reason.title).toBe('Votre abonnement a expiré');
    expect(reason.detail).toContain('3 décembre 2026');
  });

  it('says the subscription is used on another device when every screen is taken', () => {
    expect(liveFailureReason('TF1', account({ activeConnections: 1 }), true, 3, now)).toEqual({
      title: 'Abonnement déjà utilisé sur un autre appareil',
      detail: 'Il autorise 1 écran à la fois. Arrêtez la lecture sur l’autre appareil, puis réessayez.',
    });
  });

  it('knows when the account itself stops every channel', () => {
    expect(accountBlocksPlayback(null)).toBe(false);
    expect(accountBlocksPlayback(account({}))).toBe(false);
    // The provider may still count the connection that just dropped: other versions are still tried.
    expect(accountBlocksPlayback(account({ activeConnections: 1 }))).toBe(false);
    expect(accountBlocksPlayback(account({ state: 'expired' }))).toBe(true);
  });

  it('otherwise names the channel as down at the provider', () => {
    expect(liveFailureReason('TF1', account({}), true, 3, now)).toMatchObject({ title: 'TF1 ne répond pas', detail: expect.stringContaining('Ses 3 versions') });
    expect(liveFailureReason('TF1', account({ state: 'suspended' }), true, 1, now).title).toBe('Votre abonnement est bloqué');
  });
});
