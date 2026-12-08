import { buildCastLoad, castableLiveUrl, castContentType, castMayFail } from '../services/castMedia';

describe('castMedia', () => {
  it('asks a Chromecast for the HLS form of an Xtream live channel', () => {
    expect(castableLiveUrl('http://iptv.test:8080/live/u/p/42.ts')).toBe('http://iptv.test:8080/live/u/p/42.m3u8');
    expect(castableLiveUrl('http://iptv.test/live/u/p/42')).toBe('http://iptv.test/live/u/p/42.m3u8');
    expect(castableLiveUrl('http://iptv.test/live/u/p/42.m3u8?token=1')).toBe('http://iptv.test/live/u/p/42.m3u8?token=1');
    expect(castableLiveUrl('https://cdn.test/channel/index.m3u8')).toBe('https://cdn.test/channel/index.m3u8');
  });

  it('names the content type from the extension, query strings aside', () => {
    expect(castContentType('http://h/movie/u/p/7.mp4')).toBe('video/mp4');
    expect(castContentType('http://h/movie/u/p/7.MKV?x=1')).toBe('video/x-matroska');
    expect(castContentType('http://h/live/u/p/7.m3u8')).toBe('application/x-mpegURL');
    expect(castContentType('http://h/stream')).toBeUndefined();
  });

  it('flags the formats the default receiver may refuse', () => {
    expect(castMayFail('http://h/movie/u/p/7.mkv')).toBe(true);
    expect(castMayFail('http://h/movie/u/p/7.mp4')).toBe(false);
  });

  it('builds a live request without a start position', () => {
    expect(buildCastLoad({ uri: 'http://h/live/u/p/9.ts', title: 'Canal', live: true, startSeconds: 120, posterUrl: 'https://img.test/logo.png' })).toEqual({
      contentUrl: 'http://h/live/u/p/9.m3u8',
      contentType: 'application/x-mpegURL',
      streamType: 'live',
      title: 'Canal',
      images: [{ url: 'https://img.test/logo.png' }],
    });
  });

  it('resumes a movie where it stopped and drops posters the TV cannot fetch', () => {
    expect(buildCastLoad({ uri: 'http://h/movie/u/p/7.mp4', title: 'Film', subtitle: 'S1 E2', live: false, startSeconds: 754.8, posterUrl: 'file:///poster.jpg' })).toEqual({
      contentUrl: 'http://h/movie/u/p/7.mp4',
      contentType: 'video/mp4',
      streamType: 'buffered',
      title: 'Film',
      subtitle: 'S1 E2',
      images: [],
      startTime: 754,
    });
    expect(buildCastLoad({ uri: 'http://h/movie/u/p/7.mp4', title: 'Film', live: false, startSeconds: 0 }).startTime).toBeUndefined();
  });
});
