import { createKeyValueStore, type KeyValueStore } from '../platform/keyValue';
import { correctionKey, type ChannelCorrection, type ChannelCorrections } from '../services/channelDirectory';
import { invalidateCatalogData } from '../services/catalogInvalidation';
import { isContentThemeId } from '../services/contentTaxonomy';
import type { LivePlaybackHealth } from '../services/liveCatalog';

let storage: KeyValueStore | null = null;
const store = () => storage ??= createKeyValueStore('nexusplayer.live-catalog');
export const liveCatalogPreferences = {
  health(): LivePlaybackHealth {
    try {
      const value: unknown = JSON.parse(store().getString('health') ?? '{}');
      if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
      return Object.fromEntries(Object.entries(value).filter(([, raw]) => raw && typeof raw === 'object'
        && Number.isFinite(raw.at) && typeof raw.success === 'boolean'));
    } catch { return {}; }
  },
  recordPlayback(id: string, success: boolean) {
    try {
      const all = this.health();
      const previous = all[id];
      // First-frame events can repeat. Avoid repeated synchronous writes.
      if (previous?.success === success && Date.now() - previous.at < 60_000) return;
      all[id] = { at: Date.now(), success };
      const recent = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 300);
      store().set('health', JSON.stringify(Object.fromEntries(recent)));
    } catch { /* Recommendation history must never interrupt playback. */ }
  },
  read(): ChannelCorrections {
    try {
      const value: unknown = JSON.parse(store().getString('corrections') ?? '{}');
      if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
      const result: ChannelCorrections = Object.create(null);
      for (const [key, raw] of Object.entries(value)) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const item = raw as ChannelCorrection;
        result[key] = {
          ...(typeof item.name === 'string' && item.name.trim() ? { name: item.name.trim().slice(0, 120) } : {}),
          ...(isContentThemeId(item.theme) ? { theme: item.theme } : {}),
          ...(item.language === null || typeof item.language === 'string' && /^[a-z]{2,3}$/.test(item.language) ? { language: item.language } : {}),
          ...(item.country === null || typeof item.country === 'string' && /^[A-Z]{2}$/.test(item.country) ? { country: item.country } : {}),
          ...(typeof item.separate === 'boolean' ? { separate: item.separate } : {}),
        };
      }
      return result;
    } catch { return {}; }
  },
  revision: () => store().getNumber('revision') ?? 0,
  save(channels: { playlistId: string; id: string }[], correction: ChannelCorrection | null) {
    const all = this.read();
    for (const channel of channels) {
      const key = correctionKey(channel.playlistId, channel.id);
      if (correction) all[key] = correction; else delete all[key];
    }
    store().set('corrections', JSON.stringify(all));
    store().set('revision', this.revision() + 1);
    invalidateCatalogData();
  },
};
