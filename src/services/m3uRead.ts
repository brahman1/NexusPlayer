// Android, iOS and Apple TV read playlists in the Rust core (`m3uRead.native.ts`); the web and the tests use JavaScript.
export { readM3uBytesInJs as readM3uBytes, readM3uResponseInJs as readM3uResponse } from './m3uReadJs';
export type { ReadM3u } from './m3uReadJs';
