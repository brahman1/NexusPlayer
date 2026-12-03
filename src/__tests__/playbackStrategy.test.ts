import { alternateEngine, engineOrder, liveMarkerCandidates, mediaExtension, playbackPreferenceKey, redactPlaybackUri } from '../services/playbackStrategy';

describe('playback strategy', () => {
  it('selects the native engine for standard adaptive and MP4 media', () => {
    expect(engineOrder('https://media.test/live/1.m3u8', 'live')).toEqual(['native', 'vlc']);
    expect(engineOrder('https://media.test/movie/1.mp4', 'movie')).toEqual(['native', 'vlc']);
  });

  it('selects VLC first for transport streams and unusual containers', () => {
    expect(engineOrder('https://media.test/live/1.ts', 'live')).toEqual(['vlc', 'native']);
    expect(engineOrder('https://media.test/movie/1.mkv', 'movie')).toEqual(['vlc', 'native']);
  });

  it('honours a remembered engine while retaining one fallback', () => {
    expect(engineOrder('https://media.test/movie/1.mp4', 'movie', 'vlc')).toEqual(['vlc', 'native']);
    expect(alternateEngine('native')).toBe('vlc');
  });

  it('uses the native engine first on Android emulators despite a remembered VLC preference', () => {
    expect(engineOrder('https://media.test/movie/1.mkv', 'movie', 'vlc', 'android-emulator')).toEqual(['native', 'vlc']);
    expect(engineOrder('https://media.test/live/1.ts', 'live', 'vlc', 'android-emulator')).toEqual(['native', 'vlc']);
  });

  it('never sends unsupported Apple containers to the native engine', () => {
    expect(engineOrder('https://media.test/series/1.mkv', 'episode', 'native', 'ios')).toEqual(['vlc']);
    expect(engineOrder('https://media.test/movie/1.avi', 'movie', null, 'tvos')).toEqual(['vlc']);
  });

  it('uses VLC first for insecure IPTV endpoints on Apple devices', () => {
    expect(engineOrder('http://media.test/live/1.m3u8', 'live', 'native', 'ios')).toEqual(['vlc']);
    expect(engineOrder('http://media.test/movie/1.mp4', 'movie', null, 'tvos')).toEqual(['vlc', 'native']);
  });

  it('builds platform-specific live variants without exposing credentials', () => {
    expect(liveMarkerCandidates('xtream://live/42.ts', 'ios')).toEqual(['xtream://live/42.ts', 'xtream://live/42', 'xtream://live/42.m3u8']);
    expect(liveMarkerCandidates('xtream://live/42.m3u8', 'android')).toEqual(['xtream://live/42.ts', 'xtream://live/42.m3u8', 'xtream://live/42']);
    const uri = 'http://example.test/live/private-user/private-password/42.ts?token=secret';
    expect(redactPlaybackUri(uri)).toBe('http://example.test/…/42.ts');
    expect(playbackPreferenceKey(uri, 'live', 'ios')).toBe('ios:live:ts:example.test');
    expect(mediaExtension(uri)).toBe('ts');
  });
});
