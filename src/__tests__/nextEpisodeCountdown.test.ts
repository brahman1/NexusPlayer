import { NEXT_EPISODE_LEAD_SECONDS, nextEpisodeCountdown } from '../services/playbackActivity';

it('counts down the last seconds of an episode whose length is known', () => {
  expect(NEXT_EPISODE_LEAD_SECONDS).toBe(15);
  expect(nextEpisodeCountdown(2_000, 2_400)).toBeNull();
  expect(nextEpisodeCountdown(2_385, 2_400)).toBe(15);
  expect(nextEpisodeCountdown(2_390.4, 2_400)).toBe(10);
  expect(nextEpisodeCountdown(2_400, 2_400)).toBeNull();
  expect(nextEpisodeCountdown(50, undefined)).toBeNull();
  expect(nextEpisodeCountdown(55, 60)).toBeNull();
});
