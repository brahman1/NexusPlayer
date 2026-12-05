import { emptyWatchTrail, followWatchTrail, type WatchedChannel } from '../services/channelRecall';

const tf1Hd: WatchedChannel = { channelId: 'tf1-hd', versions: ['tf1-hd', 'tf1-4k'], name: 'TF1' };
const m6: WatchedChannel = { channelId: 'm6', versions: ['m6'], name: 'M6' };

test('remembers the channel watched before', () => {
  const trail = followWatchTrail(followWatchTrail(emptyWatchTrail, tf1Hd), m6);
  expect(trail.previous?.channelId).toBe('tf1-hd');
  expect(trail.current?.channelId).toBe('m6');
});

test('recalling swaps the two channels, like a TV', () => {
  let trail = followWatchTrail(followWatchTrail(emptyWatchTrail, tf1Hd), m6);
  trail = followWatchTrail(trail, trail.previous!);
  expect([trail.current?.name, trail.previous?.name]).toEqual(['TF1', 'M6']);
});

test('another version of the same channel is not a channel change', () => {
  let trail = followWatchTrail(followWatchTrail(emptyWatchTrail, m6), tf1Hd);
  trail = followWatchTrail(trail, { ...tf1Hd, channelId: 'tf1-4k' });
  expect(trail.previous?.name).toBe('M6');
  expect(trail.current?.channelId).toBe('tf1-4k');
});

test('the catalog regrouping the channel late keeps the previous one', () => {
  let trail = followWatchTrail(followWatchTrail(emptyWatchTrail, m6), { channelId: 'tf1-hd', versions: ['tf1-hd'], name: 'TF1 HD' });
  trail = followWatchTrail(trail, tf1Hd);
  expect(trail.previous?.name).toBe('M6');
  expect(trail.current).toEqual(tf1Hd);
});

test('returns the same trail when nothing changed', () => {
  const trail = followWatchTrail(emptyWatchTrail, tf1Hd);
  expect(followWatchTrail(trail, { ...tf1Hd, versions: [...tf1Hd.versions] })).toBe(trail);
});
