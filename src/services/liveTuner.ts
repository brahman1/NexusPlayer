import { MAX_LIVE_RECONNECT_ATTEMPTS } from './liveReconnect';
import { alternateEngine, type PlaybackEngine } from './playbackStrategy';
import type { Channel } from '../types/domain';
import type { LiveStation, LiveVariant } from './liveCatalog';

/**
 * What the live player is tuned to: the stream addresses of one channel (the same channel as .ts, .m3u8
 * or without extension), the one playing, the engine, and how far recovery went. Pure, so every path a
 * failing stream takes is tested without a player.
 *
 * - `generation` changes each time the picture must be opened again (the player is keyed on it).
 * - `exhausted`: every address and both engines failed; the channel cannot play as it is.
 */
export type LiveTunerState = {
  candidates: Channel[];
  index: number;
  engine: PlaybackEngine;
  engineFallbackUsed: boolean;
  attempt: number;
  generation: number;
  exhausted: boolean;
};

export type LiveTunerAction =
  /** `ordered`: the addresses already come in the order that played before; keep it. */
  | { type: 'open'; candidates: Channel[]; engine: PlaybackEngine; ordered?: boolean }
  /** The stream dropped and the player asks to reconnect on its own. */
  | { type: 'reconnect' }
  /** The viewer pressed "Try again". */
  | { type: 'retry' }
  /** The picture is playing. */
  | { type: 'ready' }
  /** The engine could not play this address; `canAlternate` when the other engine may. */
  | { type: 'failure'; canAlternate: boolean }
  | { type: 'favorite'; ids: readonly string[]; favorite: boolean };

export const initialLiveTuner: LiveTunerState = { candidates: [], index: 0, engine: 'native', engineFallbackUsed: false, attempt: 0, generation: 0, exhausted: false };

/** VLC opens transport streams best: when it plays first, the .ts address goes first. */
export function orderLiveCandidates(candidates: Channel[], engine: PlaybackEngine) {
  const ts = engine === 'vlc' ? candidates.find((item) => /\.ts(?:[?#]|$)/i.test(item.streamUrl)) : undefined;
  return ts ? [ts, ...candidates.filter((item) => item !== ts)] : candidates;
}

export function tunedChannel(state: LiveTunerState): Channel | null {
  return state.candidates[state.index] ?? null;
}

export function liveTuner(state: LiveTunerState, action: LiveTunerAction): LiveTunerState {
  switch (action.type) {
    case 'open':
      return { ...initialLiveTuner, candidates: action.ordered ? action.candidates : orderLiveCandidates(action.candidates, action.engine), engine: action.engine };
    case 'reconnect': {
      const next = state.index + 1;
      return next < state.candidates.length
        ? { ...state, index: next, attempt: 0, generation: state.generation + 1 }
        : { ...state, attempt: Math.min(state.attempt + 1, MAX_LIVE_RECONNECT_ATTEMPTS), generation: state.generation + 1 };
    }
    case 'retry':
      return { ...state, attempt: 0, exhausted: false, generation: state.generation + 1 };
    case 'ready':
      return state.attempt === 0 && !state.exhausted ? state : { ...state, attempt: 0, exhausted: false };
    case 'failure': {
      const next = state.index + 1;
      if (next < state.candidates.length) return { ...state, index: next, generation: state.generation + 1 };
      if (!state.engineFallbackUsed && action.canAlternate) return { ...state, engineFallbackUsed: true, engine: alternateEngine(state.engine), generation: state.generation + 1 };
      return state.exhausted ? state : { ...state, exhausted: true };
    }
    case 'favorite': {
      const ids = new Set(action.ids);
      return { ...state, candidates: state.candidates.map((item) => ids.has(item.id) ? { ...item, isFavorite: action.favorite } : item) };
    }
  }
}

/**
 * When every address of a version failed, the next version of the same channel to open: the best one
 * `pick` chooses among those not tried yet, three versions at most per channel so a dead channel never
 * loops. IPTV channels come in several versions (FHD, HD, SD, backup, another subscription).
 */
export const MAX_LIVE_VERSIONS = 3;
export function nextLiveVersion(station: LiveStation, tried: ReadonlySet<string>, pick: (station: LiveStation) => LiveVariant): LiveVariant | null {
  if (tried.size >= MAX_LIVE_VERSIONS) return null;
  const left = station.variants.filter((variant) => !tried.has(variant.id));
  return left.length ? pick({ ...station, variants: left }) : null;
}

/** How the viewer tells two versions apart: the quality, numbered when two share it. */
export function liveVersionLabel(station: LiveStation, variant: LiveVariant) {
  const quality = variant.quality ? variant.quality.toUpperCase() : null;
  const twins = station.variants.filter((item) => item.quality === variant.quality);
  if (quality && twins.length === 1) return quality;
  const number = twins.indexOf(variant) + 1;
  return quality ? `${quality} ${number}` : `version ${number}`;
}
