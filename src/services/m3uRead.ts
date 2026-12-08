// Android reads playlists in the Rust core (`m3uRead.android.ts`); elsewhere, JavaScript does.
export { readM3uBytesInJs as readM3uBytes, readM3uResponseInJs as readM3uResponse } from './m3uReadJs';
export type { ReadM3u } from './m3uReadJs';
