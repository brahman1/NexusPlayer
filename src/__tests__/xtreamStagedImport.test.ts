import { importXtream, XtreamPartialImportError } from '../services/xtreamImportService';
import { fetchXtreamSection, verifyXtreamAccount } from '../services/xtreamClient';
import { finishXtreamStagedImport, storeXtreamLiveSource, storeXtreamSection } from '../repositories/XtreamImportRepository';
import { saveCredentials } from '../storage/credentialVault';
import { invalidateCatalogData } from '../services/catalogInvalidation';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { mediaPlan } from '../storage/mediaPlan';
import { subscriptions } from '../storage/subscriptions';
import type { SubscriptionStatus } from '../services/subscriptionStatus';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('../services/xtreamClient', () => ({ ...jest.requireActual('../services/xtreamClient'), verifyXtreamAccount: jest.fn(), fetchXtreamSection: jest.fn() }));
jest.mock('../repositories/XtreamImportRepository', () => ({ storeXtreamLiveSource: jest.fn(), storeXtreamSection: jest.fn(), finishXtreamStagedImport: jest.fn() }));
jest.mock('../repositories/XtreamSyncRepository', () => ({ syncXtreamCatalog: jest.fn() }));
jest.mock('../repositories/AggregationRepository', () => ({ aggregationRepository: { ensure: jest.fn(), idle: jest.fn(async () => undefined) }, providerPayloadHead: '', providerPayloadConflict: '', serializeProviderPayload: JSON.stringify }));
jest.mock('../storage/credentialVault', () => ({ saveCredentials: jest.fn(), loadCredentials: jest.fn(), deleteCredentials: jest.fn() }));
jest.mock('../storage/database', () => ({ getDatabase: jest.fn() }));
jest.mock('../services/catalogInvalidation', () => ({ invalidateCatalogData: jest.fn() }));
jest.mock('../storage/subscriptions', () => ({ subscriptions: { set: jest.fn(), get: jest.fn(), remove: jest.fn() } }));

const credentials = { username: 'user', password: 'secret' };
const events: string[] = [];
const account: SubscriptionStatus = { state: 'active', expiresAt: Date.UTC(2027, 2, 12), maxConnections: 1, activeConnections: 0, trial: false, checkedAt: 1 };
beforeEach(() => {
  jest.clearAllMocks(); events.length = 0;
  jest.mocked(verifyXtreamAccount).mockImplementation(async () => { events.push('verify'); return account; });
  jest.mocked(fetchXtreamSection).mockImplementation(async (_server, _credentials, section) => { events.push(`fetch:${section}`); return { categories: [], items: [] } as never; });
  jest.mocked(storeXtreamLiveSource).mockImplementation(async () => { events.push('store:live'); return 3; });
  jest.mocked(storeXtreamSection).mockImplementation(async (_id, section) => { events.push(`store:${section}`); return section === 'vod' ? 5 : 2; });
  jest.mocked(saveCredentials).mockImplementation(async () => { events.push('credentials'); });
  jest.mocked(aggregationRepository.idle).mockImplementation(async () => { events.push('live-pass-done'); });
});

it('stops once the channels are classified and searchable: films and series wait for the viewer’s choice', async () => {
  const stages: string[] = [];
  const result = await importXtream('Source', 'https://iptv.example.test/', credentials, progress => stages.push(`${progress.stage}:${progress.channels}/${progress.movies}/${progress.series}`));
  expect(events).toEqual(['verify', 'fetch:live', 'store:live', 'credentials', 'live-pass-done']);
  expect(stages).toEqual(['connecting:0/0/0', 'live:0/0/0', 'live-saving:0/0/0', 'live-organizing:3/0/0', 'done:3/0/0']);
  expect(result).toEqual(expect.objectContaining({ channels: 3, movies: 0, series: 0 }));
  expect(mediaPlan.choice(result.playlistId)).toBe('ask');
  expect(storeXtreamSection).not.toHaveBeenCalled();
  expect(finishXtreamStagedImport).toHaveBeenCalledWith(result.playlistId, null);
  // The channels refresh the screens; nothing else came.
  expect(invalidateCatalogData).toHaveBeenCalledTimes(1);
});

it('on Samsung and LG, commits Live and makes it browsable before downloading movies, then series', async () => {
  const stages: string[] = [];
  const result = await importXtream('Source', 'https://iptv.example.test/', credentials, progress => stages.push(`${progress.stage}:${progress.channels}/${progress.movies}/${progress.series}`), { media: true });
  // The movies are written once the Live pass is over: written during it, they would make it start over.
  expect(events).toEqual(['verify', 'fetch:live', 'store:live', 'credentials', 'fetch:vod', 'live-pass-done', 'store:vod', 'fetch:series', 'store:series']);
  // The account answer is kept for the source card: end date and screens.
  expect(subscriptions.set).toHaveBeenCalledWith(result.playlistId, account);
  expect(stages).toEqual(['connecting:0/0/0', 'live:0/0/0', 'live-saving:0/0/0', 'movies:3/0/0', 'series:3/5/0', 'done:3/5/2']);
  expect(result).toEqual(expect.objectContaining({ channels: 3, movies: 5, series: 2 }));
  expect(jest.mocked(storeXtreamLiveSource).mock.calls[0]![2]).toBe('https://iptv.example.test');
  expect(finishXtreamStagedImport).toHaveBeenCalledWith(result.playlistId, null);
  expect(mediaPlan.choice(result.playlistId)).toBe('loaded');
  // Live, then the final state refresh the catalog screens: one pass for the channels, one for movies and series.
  expect(invalidateCatalogData).toHaveBeenCalledTimes(2);
});

it('keeps an installed Live source usable when a later section fails', async () => {
  const failure = new Error('Network request failed');
  jest.mocked(fetchXtreamSection).mockImplementation(async (_server, _credentials, section) => { if (section === 'vod') throw failure; return { categories: [], items: [] } as never; });
  const caught = await importXtream('Source', 'https://iptv.example.test', credentials, undefined, { media: true }).catch(error => error);
  expect(caught).toBeInstanceOf(XtreamPartialImportError);
  expect(caught.counts).toEqual({ channels: 3, movies: 0, series: 0 });
  expect(caught.cause).toBe(failure);
  expect(saveCredentials).toHaveBeenCalledTimes(1);
  expect(finishXtreamStagedImport).toHaveBeenCalledWith(caught.playlistId, caught.message);
  expect(storeXtreamSection).not.toHaveBeenCalled();
});

it('stores nothing when the account is refused', async () => {
  jest.mocked(verifyXtreamAccount).mockRejectedValue(new Error('denied'));
  await expect(importXtream('Source', 'https://iptv.example.test', credentials)).rejects.toThrow('denied');
  expect(storeXtreamLiveSource).not.toHaveBeenCalled();
  expect(saveCredentials).not.toHaveBeenCalled();
});
