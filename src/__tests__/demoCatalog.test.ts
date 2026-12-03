import { DEMO_MEDIA } from '../services/demoContent';
import { LEGAL_URLS, OPEN_MEDIA_CREDITS } from '../services/legal';

describe('legal demo catalog', () => {
  it('only references secure public media endpoints', () => {
    const urls = [
      DEMO_MEDIA.live.streamUrl,
      ...DEMO_MEDIA.movies.flatMap((movie) => [movie.streamUrl, movie.posterUrl]),
      ...DEMO_MEDIA.series.episodes.map((episode) => episode[3]),
    ];
    expect(urls.length).toBeGreaterThanOrEqual(6);
    expect(urls.every((url) => url.startsWith('https://'))).toBe(true);
    expect(urls.some((url) => /username|password|get\.php/i.test(url))).toBe(false);
  });

  it('provides attribution for every open work and public legal pages', () => {
    expect(OPEN_MEDIA_CREDITS.map((credit) => credit.title)).toEqual(expect.arrayContaining(['Big Buck Bunny', 'Elephants Dream', 'Sintel']));
    expect(OPEN_MEDIA_CREDITS.every((credit) => credit.license.startsWith('Creative Commons'))).toBe(true);
    expect(Object.values(LEGAL_URLS).every((url) => url === null || url.startsWith('https://'))).toBe(true);
  });
});
