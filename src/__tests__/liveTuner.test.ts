import { initialLiveTuner, liveTuner, liveVersionLabel, MAX_LIVE_VERSIONS, nextLiveVersion, orderLiveCandidates, tunedChannel, type LiveTunerAction, type LiveTunerState } from '../services/liveTuner';
import type { LiveStation, LiveVariant } from '../services/liveCatalog';
import { MAX_LIVE_RECONNECT_ATTEMPTS } from '../services/liveReconnect';
import type { Channel } from '../types/domain';

const channel = (streamUrl: string): Channel => ({ id: 'one', name: 'TF1', displayName: 'TF1', playlistId: 'source', categoryId: null, streamUrl, tvgId: null, tvgName: null, logoUrl: null, country: 'FR', language: 'fr', isFavorite: false, lastWatchedAt: null });
const addresses = [channel('http://x/live/1.ts'), channel('http://x/live/1.m3u8'), channel('http://x/live/1')];
const run = (actions: LiveTunerAction[], from: LiveTunerState = initialLiveTuner) => actions.reduce(liveTuner, from);
const opened = run([{ type: 'open', candidates: addresses, engine: 'native' }]);

describe('live tuner', () => {
  it('opens on the first address with a clean slate', () => {
    expect(tunedChannel(opened)?.streamUrl).toBe('http://x/live/1.ts');
    expect(opened).toMatchObject({ index: 0, engine: 'native', attempt: 0, generation: 0, exhausted: false });
    expect(tunedChannel(initialLiveTuner)).toBeNull();
  });

  it('puts the transport stream first when VLC plays', () => {
    const hlsFirst = [addresses[1]!, addresses[0]!, addresses[2]!];
    expect(orderLiveCandidates(hlsFirst, 'vlc').map((item) => item.streamUrl)).toEqual(['http://x/live/1.ts', 'http://x/live/1.m3u8', 'http://x/live/1']);
    expect(orderLiveCandidates(hlsFirst, 'native')).toBe(hlsFirst);
  });

  it('keeps the order of a format that played before, even with VLC', () => {
    const hlsFirst = [addresses[1]!, addresses[0]!, addresses[2]!];
    expect(tunedChannel(liveTuner(initialLiveTuner, { type: 'open', candidates: hlsFirst, engine: 'vlc', ordered: true }))?.streamUrl).toBe('http://x/live/1.m3u8');
  });

  it('tries every address, then the other engine once, then gives up without looping', () => {
    let state = run([{ type: 'failure', canAlternate: true }], opened);
    expect(tunedChannel(state)?.streamUrl).toBe('http://x/live/1.m3u8');
    state = run([{ type: 'failure', canAlternate: true }, { type: 'failure', canAlternate: true }], state);
    expect(state).toMatchObject({ index: 2, engine: 'vlc', engineFallbackUsed: true, exhausted: false, generation: 3 });
    state = liveTuner(state, { type: 'failure', canAlternate: true });
    expect(state).toMatchObject({ engine: 'vlc', exhausted: true, generation: 3 });
    // Further failures change nothing: the player is not opened again.
    expect(liveTuner(state, { type: 'failure', canAlternate: true })).toBe(state);
  });

  it('gives up at once when the other engine cannot play the stream', () => {
    const state = run([{ type: 'failure', canAlternate: false }, { type: 'failure', canAlternate: false }, { type: 'failure', canAlternate: false }], opened);
    expect(state).toMatchObject({ engine: 'native', exhausted: true });
  });

  it('reconnects through the addresses, then counts attempts up to the limit', () => {
    let state = run([{ type: 'reconnect' }, { type: 'reconnect' }], opened);
    expect(state).toMatchObject({ index: 2, attempt: 0, generation: 2 });
    for (let i = 0; i < MAX_LIVE_RECONNECT_ATTEMPTS + 2; i++) state = liveTuner(state, { type: 'reconnect' });
    expect(state.attempt).toBe(MAX_LIVE_RECONNECT_ATTEMPTS);
  });

  it('resets the attempts when the picture plays, and keeps the same state when nothing changes', () => {
    const dropped = run([{ type: 'reconnect' }, { type: 'reconnect' }, { type: 'reconnect' }], opened);
    expect(dropped.attempt).toBe(1);
    expect(liveTuner(dropped, { type: 'ready' }).attempt).toBe(0);
    expect(liveTuner(opened, { type: 'ready' })).toBe(opened);
  });

  it('opens the stream again when the viewer retries', () => {
    const given = run([{ type: 'failure', canAlternate: false }, { type: 'failure', canAlternate: false }, { type: 'failure', canAlternate: false }], opened);
    const retried = liveTuner(given, { type: 'retry' });
    expect(retried).toMatchObject({ exhausted: false, attempt: 0, generation: given.generation + 1 });
  });

  it('marks the channel favorite without reopening it', () => {
    const state = liveTuner(opened, { type: 'favorite', ids: ['one'], favorite: true });
    expect(state.candidates.every((item) => item.isFavorite)).toBe(true);
    expect(state.generation).toBe(opened.generation);
  });
});

describe('live versions', () => {
  const variant = (id: string, quality: LiveVariant['quality']) => ({ id, quality }) as LiveVariant;
  const station = { id: 'tf1', name: 'TF1', variants: [variant('fhd', 'fhd'), variant('hd', 'hd'), variant('sd', 'sd'), variant('backup', 'hd')] } as LiveStation;
  const first = (item: LiveStation) => item.variants[0]!;

  it('moves to the best version not tried yet', () => {
    expect(nextLiveVersion(station, new Set(['fhd']), first)?.id).toBe('hd');
    expect(nextLiveVersion(station, new Set(['fhd', 'hd']), first)?.id).toBe('sd');
  });

  it('stops after three versions, or when none is left', () => {
    expect(MAX_LIVE_VERSIONS).toBe(3);
    expect(nextLiveVersion(station, new Set(['fhd', 'hd', 'sd']), first)).toBeNull();
    expect(nextLiveVersion({ ...station, variants: [variant('only', 'hd')] }, new Set(['only']), first)).toBeNull();
  });

  it('names a version by its quality, numbered when two share it', () => {
    expect(liveVersionLabel(station, station.variants[0]!)).toBe('FHD');
    expect(liveVersionLabel(station, station.variants[3]!)).toBe('HD 2');
    const unnamed = [variant('a', null), variant('b', null)];
    expect(liveVersionLabel({ ...station, variants: unnamed }, unnamed[1]!)).toBe('version 2');
  });
});
