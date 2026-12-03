import * as SecureStore from 'expo-secure-store';
import { getDatabase } from './database';
import { TmdbEnricher, type EnrichmentResult } from '../aggregation/enrichment';
import type { NormalizedContent } from '../aggregation/models';
let currentClient: Promise<TmdbEnricher> | null = null;
let requests = 0;
export const metadataRequestCount = () => requests;

/** Owner configuration, not an EXPO_PUBLIC secret. Disabled unless access and attribution are explicitly confirmed. */
export async function configureMetadataAccess(token: string, authorized: boolean, approvedLogoUrl: string) {
  const logo = new URL(approvedLogoUrl);
  if (!authorized || logo.protocol !== 'https:' || !/(^|\.)themoviedb\.org$/.test(logo.hostname)) throw new Error('Authorized metadata access and approved TMDB attribution required');
  await SecureStore.setItemAsync('nexus.metadata.access', JSON.stringify({ token, authorized, approvedLogoUrl }));
  currentClient = null;
}
export async function metadataAttribution() {
  try {
    const access = JSON.parse(await SecureStore.getItemAsync('nexus.metadata.access') ?? '{}');
    return access.authorized && typeof access.approvedLogoUrl === 'string' ? access.approvedLogoUrl as string : null;
  } catch { return null; }
}
async function createClient() {
  let access: { token?: string; authorized?: boolean; approvedLogoUrl?: string } = {};
  try { access = JSON.parse(await SecureStore.getItemAsync('nexus.metadata.access') ?? '{}'); } catch { /* Remain disabled. */ }
  const db = await getDatabase();
  return new TmdbEnricher({ token: access.token, authorized: access.authorized === true, attributionConfigured: Boolean(access.approvedLogoUrl),
    transport: (url, options) => { requests++; return fetch(url, options); }, cache: {
    async read(key) {
      const row = await db.getFirstAsync<{ payload: string }>('SELECT payload FROM metadata_cache WHERE cache_key=? AND expires_at>?', key, Date.now());
      try { return row ? JSON.parse(row.payload) as EnrichmentResult : null; } catch { return null; }
    },
    async write(key, value, ttl) {
      await db.runAsync(`INSERT INTO metadata_cache(cache_key,payload,expires_at,negative) VALUES(?,?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,expires_at=excluded.expires_at,negative=excluded.negative`, key, JSON.stringify(value), Date.now() + ttl, value.status === 'verified' ? 0 : 1);
    },
  } });
}
export async function enrichMetadata(content: NormalizedContent, language: 'fr-FR' | 'en-US'): Promise<EnrichmentResult> {
  currentClient ??= createClient();
  return (await currentClient).enrich(content, language);
}
