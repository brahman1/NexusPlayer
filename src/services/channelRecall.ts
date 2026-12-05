/** A channel as the recall key remembers it: the version that played and the versions of its channel. */
export type WatchedChannel = { channelId: string; versions: string[]; name: string };
export type WatchTrail = { current: WatchedChannel | null; previous: WatchedChannel | null };

export const emptyWatchTrail: WatchTrail = { current: null, previous: null };

/**
 * The previous channel, like a TV's recall key. Another version of the same channel (a failover, a quality
 * picked) or the catalog regrouping the channel late is not a channel change: the previous one stays.
 * Returns the same trail when nothing changed, so it can be followed while rendering.
 */
export function followWatchTrail(trail: WatchTrail, now: WatchedChannel): WatchTrail {
  const { current } = trail;
  if (current && current.channelId === now.channelId && current.name === now.name && current.versions.join() === now.versions.join()) return trail;
  const sameChannel = current !== null && (current.versions.includes(now.channelId) || now.versions.includes(current.channelId));
  return { current: now, previous: sameChannel ? trail.previous : current };
}
