import { isRecoverableLiveError, LIVE_STALL_WINDOW_MS, liveReconnectDelay, MAX_LIVE_RECONNECT_ATTEMPTS, recordLiveStall } from '../services/liveReconnect';

describe('reconnexion du direct', () => {
  it('applique une temporisation progressive et plafonnée', () => {
    expect(Array.from({ length: MAX_LIVE_RECONNECT_ATTEMPTS }, (_, attempt) => liveReconnectDelay(attempt))).toEqual([1_000, 2_000, 4_000, 8_000]);
    expect(liveReconnectDelay(99)).toBe(8_000);
  });

  it.each(['network unavailable', 'socket closed', 'request timed out', undefined])('réessaie une panne temporaire : %s', (message) => {
    expect(isRecoverableLiveError(message)).toBe(true);
  });

  it.each(['HTTP 403 forbidden', '404 not found', 'unsupported codec'])('ne boucle pas sur une panne permanente : %s', (message) => {
    expect(isRecoverableLiveError(message)).toBe(false);
  });

  it('reconnecte une version qui se fige, puis la quitte au 3e gel dans la fenêtre', () => {
    const first = recordLiveStall([], 1_000);
    expect(first).toEqual({ history: [1_000], failover: false });
    const second = recordLiveStall(first.history, 61_000);
    expect(second.failover).toBe(false);
    expect(recordLiveStall(second.history, 121_000)).toEqual({ history: [1_000, 61_000, 121_000], failover: true });
  });

  it('oublie les gels sortis de la fenêtre : une coupure de temps en temps ne fait pas quitter la version', () => {
    const old = [0, 60_000];
    expect(recordLiveStall(old, LIVE_STALL_WINDOW_MS + 1)).toEqual({ history: [60_000, LIVE_STALL_WINDOW_MS + 1], failover: false });
  });
});
