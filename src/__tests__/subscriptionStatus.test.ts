import { describeSubscription, readSubscription, subscriptionNeedingAttention, type SubscriptionStatus } from '../services/subscriptionStatus';

const now = Date.UTC(2026, 11, 5, 12);
const day = 24 * 60 * 60 * 1000;
const at = (days: number) => String(Math.floor((now + days * day) / 1000));
const read = (info: Record<string, unknown>) => readSubscription({ auth: 1, status: 'Active', ...info }, now)!;

describe('subscription status', () => {
  it('reads the end date and the screens of an Xtream account', () => {
    expect(read({ exp_date: at(97), max_connections: '1', active_cons: '0', is_trial: '0' })).toEqual({ state: 'active', expiresAt: Number(at(97)) * 1000, maxConnections: 1, activeConnections: 0, trial: false, checkedAt: now });
    expect(read({ exp_date: null, max_connections: '' })).toMatchObject({ expiresAt: null, maxConnections: null, activeConnections: null });
  });

  it('knows an account is over even when the provider still calls it active', () => {
    expect(read({ exp_date: at(-1) }).state).toBe('expired');
    expect(read({ status: 'Expired' }).state).toBe('expired');
    expect(read({ status: 'Banned' }).state).toBe('suspended');
    expect(read({ status: 'Disabled' }).state).toBe('suspended');
    expect(readSubscription({ auth: 0 }, now)!.state).toBe('refused');
    expect(readSubscription({ auth: 1, status: 12 }, now)!.state).toBe('refused');
    expect(readSubscription(undefined, now)).toBeNull();
  });

  it('says it in the viewer’s words, louder as the end comes', () => {
    expect(describeSubscription(read({ exp_date: at(97), max_connections: '1' }), 'fr', now)).toEqual({ tone: 'normal', text: 'Valable jusqu’au 12 mars 2027 · 1 écran à la fois' });
    expect(describeSubscription(read({ exp_date: at(5), max_connections: '2' }), 'fr', now)).toEqual({ tone: 'warning', text: 'Expire dans 5 jours, le 10 décembre 2026 · 2 écrans à la fois' });
    expect(describeSubscription(read({ exp_date: at(0.5) }), 'en', now)).toMatchObject({ tone: 'warning', text: 'Expires tomorrow, on 6 December 2026' });
    // Counted in calendar days: a few minutes over five days is still « dans 5 jours ».
    expect(describeSubscription(read({ exp_date: at(5 + 1 / 1440) }), 'fr', now).text).toBe('Expire dans 5 jours, le 10 décembre 2026');
    expect(describeSubscription(read({ exp_date: at(0.25) }), 'fr', now).text).toBe('Expire aujourd’hui, le 5 décembre 2026');
    expect(describeSubscription(read({ exp_date: at(-3) }), 'fr', now)).toEqual({ tone: 'danger', text: 'Abonnement expiré le 2 décembre 2026' });
    expect(describeSubscription(read({ is_trial: '1' }), 'fr', now).text).toBe('Essai · Sans date de fin');
  });

  it('brings the expired source, then the nearest end, to the home screen', () => {
    const source = (id: string, status: SubscriptionStatus) => ({ id, status });
    const far = source('far', read({ exp_date: at(200) }));
    const soon = source('soon', read({ exp_date: at(3) }));
    const sooner = source('sooner', read({ exp_date: at(2) }));
    const over = source('over', read({ exp_date: at(-10) }));
    expect(subscriptionNeedingAttention([far], now)).toBeNull();
    expect(subscriptionNeedingAttention([far, soon, sooner], now)?.id).toBe('sooner');
    expect(subscriptionNeedingAttention([soon, over], now)?.id).toBe('over');
  });
});
