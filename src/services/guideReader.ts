import type { SQLiteDatabase } from '../storage/sqliteTypes';

/**
 * A guide read by the core (`core/src/guide.rs`): it unpacks gzip, keeps the programmes of the wanted
 * channels in the window and holds them until `store` writes them on a transaction's connection.
 * Android, iOS and Apple TV have it (`guideReader.native.ts`); the web and the tests read the guide in TypeScript
 * (`createXmltvStream`).
 */
export type CoreGuideReader = {
  /** The next bytes as downloaded, cut anywhere; returns how many programmes wait to be written (read off the JavaScript thread on devices). */
  push(bytes: Uint8Array): number | Promise<number>;
  /** The guide is complete; returns how many programmes wait to be written. */
  finish(): number;
  /** Programmes kept so far, written or not. */
  programmes(): number;
  /** Distinct titles of the programmes kept. */
  titles(): string[];
  /** Writes the programmes waiting, marked `syncStamp`; returns how many. */
  store(connection: SQLiteDatabase, playlistId: string, syncStamp: number): Promise<number>;
  close(): void;
};

export function createCoreGuideReader(_channels: string[], _from: string, _to: string): CoreGuideReader | null {
  return null;
}
