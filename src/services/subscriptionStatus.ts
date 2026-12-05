/**
 * What the provider says about an Xtream subscription: until when it runs and how many screens it allows.
 * IPTV subscriptions expire once a year and their owners rarely know the date; many allow a single
 * screen, so a second device cuts the first. Read from the account call the app already makes.
 */
export type SubscriptionState = 'active' | 'expired' | 'suspended' | 'refused';
export type SubscriptionStatus = {
  state: SubscriptionState;
  /** Epoch milliseconds, or null when the provider gives no end date (unlimited). */
  expiresAt: number | null;
  maxConnections: number | null;
  activeConnections: number | null;
  trial: boolean;
  checkedAt: number;
};

export const EXPIRY_WARNING_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

const count = (value: unknown) => {
  const number = Number(value);
  return value !== null && value !== '' && Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
};

/** Reads the `user_info` of an Xtream account answer; null when there is none. */
export function readSubscription(userInfo: unknown, now = Date.now()): SubscriptionStatus | null {
  if (!userInfo || typeof userInfo !== 'object') return null;
  const info = userInfo as Record<string, unknown>;
  const seconds = count(info.exp_date);
  const expiresAt = seconds ? seconds * 1000 : null;
  // A status that is not text is a malformed answer: refused, like a wrong password.
  const status = info.status === undefined || info.status === null ? 'active' : typeof info.status === 'string' ? info.status.trim().toLowerCase() : null;
  const state: SubscriptionState = Number(info.auth) !== 1 || status === null ? 'refused'
    : status === 'expired' || (expiresAt !== null && expiresAt <= now) ? 'expired'
      : status === 'active' || status === '' ? 'active' : 'suspended';
  return {
    state, expiresAt,
    maxConnections: count(info.max_connections) || null,
    activeConnections: count(info.active_cons),
    trial: String(info.is_trial ?? '0') === '1',
    checkedAt: now,
  };
}

/** Calendar days to the end date, as the viewer counts them: 0 today, 1 tomorrow. */
export function daysLeft(status: SubscriptionStatus, now = Date.now()) {
  if (status.expiresAt === null) return null;
  const midnight = (time: number) => { const date = new Date(time); return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()); };
  return Math.round((midnight(status.expiresAt) - midnight(now)) / DAY);
}

export type SubscriptionTone = 'normal' | 'warning' | 'danger';
/** One line for the source card, in the viewer's words, and how loud it should be. */
export function describeSubscription(status: SubscriptionStatus, language: 'fr' | 'en', now = Date.now()): { text: string; tone: SubscriptionTone } {
  const fr = language === 'fr';
  const date = status.expiresAt === null ? '' : new Date(status.expiresAt).toLocaleDateString(fr ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const screens = status.maxConnections === null ? '' : fr
    ? ` · ${status.maxConnections} écran${status.maxConnections > 1 ? 's' : ''} à la fois`
    : ` · ${status.maxConnections} screen${status.maxConnections > 1 ? 's' : ''} at a time`;
  const trial = status.trial ? (fr ? 'Essai · ' : 'Trial · ') : '';
  if (status.state === 'refused') return { tone: 'danger', text: fr ? 'Identifiants refusés par le fournisseur' : 'Credentials refused by the provider' };
  if (status.state === 'suspended') return { tone: 'danger', text: fr ? 'Abonnement suspendu par le fournisseur' : 'Subscription suspended by the provider' };
  if (status.state === 'expired') return { tone: 'danger', text: date ? (fr ? `Abonnement expiré le ${date}` : `Subscription expired on ${date}`) : (fr ? 'Abonnement expiré' : 'Subscription expired') };
  const left = daysLeft(status, now);
  if (left === null) return { tone: 'normal', text: `${trial}${fr ? 'Sans date de fin' : 'No end date'}${screens}` };
  if (left <= EXPIRY_WARNING_DAYS) {
    const when = left <= 0 ? (fr ? 'aujourd’hui' : 'today') : left === 1 ? (fr ? 'demain' : 'tomorrow') : fr ? `dans ${left} jours` : `in ${left} days`;
    return { tone: 'warning', text: `${trial}${fr ? `Expire ${when}, le ${date}` : `Expires ${when}, on ${date}`}${screens}` };
  }
  return { tone: 'normal', text: `${trial}${fr ? `Valable jusqu’au ${date}` : `Valid until ${date}`}${screens}` };
}

/** The subscription the viewer should hear about first on the home screen: expired, then the nearest end. */
export function subscriptionNeedingAttention<T extends { status: SubscriptionStatus }>(items: T[], now = Date.now()): T | null {
  const urgent = items.filter(({ status }) => status.state !== 'active' || (daysLeft(status, now) ?? Infinity) <= EXPIRY_WARNING_DAYS);
  return urgent.sort((a, b) => (a.status.state === 'active' ? 1 : 0) - (b.status.state === 'active' ? 1 : 0) || (a.status.expiresAt ?? Infinity) - (b.status.expiresAt ?? Infinity))[0] ?? null;
}
