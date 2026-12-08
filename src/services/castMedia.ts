import { liveFormatOf } from './playbackStrategy';

/** What a Chromecast is asked to play: the address, how to read it, and what to show on the TV. */
export type CastMedia = {
  uri: string;
  title: string;
  subtitle?: string;
  posterUrl?: string | null;
  live: boolean;
  /** Where to start, in seconds (ignored for live TV). */
  startSeconds?: number;
};

export type CastLoad = {
  contentUrl: string;
  contentType?: string;
  streamType: 'live' | 'buffered';
  title: string;
  subtitle?: string;
  images: { url: string }[];
  startTime?: number;
};

const CONTENT_TYPES: Record<string, string> = {
  m3u8: 'application/x-mpegURL',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  ts: 'video/mp2t',
  avi: 'video/x-msvideo',
};

function extensionOf(url: string) {
  const path = url.split(/[?#]/)[0] ?? '';
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** The MIME type a Cast receiver needs to read the address, when its extension tells it. */
export function castContentType(url: string): string | undefined {
  return CONTENT_TYPES[extensionOf(url)];
}

/**
 * The address of a live channel for a Chromecast. A Cast receiver reads HLS, not a raw MPEG-TS
 * stream, so an Xtream live address is asked for in its `.m3u8` form; any other address is kept.
 */
export function castableLiveUrl(url: string): string {
  if (liveFormatOf(url) === null) return url;
  return url.replace(/(\/live\/[^/]+\/[^/]+\/\d+)(?:\.(?:ts|m3u8))?(?=[?#]|$)/i, '$1.m3u8');
}

/**
 * Formats a Chromecast may refuse with Google's default receiver: Matroska, AVI and raw MPEG-TS
 * files depend on the model and the codecs inside, so the TV may answer with an error.
 */
export function castMayFail(url: string): boolean {
  return ['mkv', 'avi', 'ts'].includes(extensionOf(url));
}

/** The load request sent to the receiver. Never carries anything but the address, the title and the poster. */
export function buildCastLoad(media: CastMedia): CastLoad {
  const contentUrl = media.live ? castableLiveUrl(media.uri) : media.uri;
  const startTime = !media.live && media.startSeconds && media.startSeconds >= 1 ? Math.floor(media.startSeconds) : undefined;
  return {
    contentUrl,
    contentType: castContentType(contentUrl),
    streamType: media.live ? 'live' : 'buffered',
    title: media.title,
    ...(media.subtitle ? { subtitle: media.subtitle } : {}),
    images: media.posterUrl && /^https?:\/\//i.test(media.posterUrl) ? [{ url: media.posterUrl }] : [],
    ...(startTime !== undefined ? { startTime } : {}),
  };
}
