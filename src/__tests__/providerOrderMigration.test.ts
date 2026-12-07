import * as migrations from '../storage/migrations';
import { xtreamProviderOrder } from '../services/xtreamClient';

type Sqlite = { exec(sql: string): void; close(): void; prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown; run(...params: unknown[]): unknown } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite };

describe('the provider order of channels already imported', () => {
  it('is read from the provider entry saved with each channel, without a new synchronization', () => {
    const db = new DatabaseSync(':memory:');
    for (let n = 1; n < 35; n++) db.exec((migrations as unknown as Record<string, string>)[`migrationV${n}`]!);
    db.exec("INSERT INTO playlists(id,name,source_kind,sync_status,created_at,updated_at) VALUES('p','Mon abonnement','xtream','ready','now','now')");
    const channel = (id: string, num: unknown) => {
      db.prepare("INSERT INTO channels(id,playlist_id,name,stream_url) VALUES(?,'p',?,'')").run(id, id);
      if (num !== undefined) db.prepare("INSERT INTO aggregation_payloads(playlist_id,kind,legacy_id,payload) VALUES('p','channel',?,?)").run(id, JSON.stringify({ num }));
    };
    channel('tf1', 1); channel('tfx', '11'); channel('empty', ''); channel('none', undefined);
    const revision = () => (db.prepare('SELECT value FROM live_catalog_revision WHERE id=1').get() as { value: number }).value;
    const before = revision();
    db.exec(migrations.migrationV35);
    expect(db.prepare('SELECT id, provider_order AS orderNumber FROM channels ORDER BY id').all()).toEqual([
      { id: 'empty', orderNumber: null }, { id: 'none', orderNumber: null }, { id: 'tf1', orderNumber: 1 }, { id: 'tfx', orderNumber: 11 },
    ]);
    // The live catalog is built again once, then each change of order moves it.
    expect(revision()).toBe(before + 1);
    db.exec("UPDATE channels SET provider_order = 2 WHERE id = 'tf1'");
    expect(revision()).toBe(before + 2);
    db.close();
  });
});

describe('the provider order of a channel read from Xtream', () => {
  it('is its num, else its place in the list', () => {
    expect(xtreamProviderOrder({ num: 7 }, 0)).toBe(7);
    expect(xtreamProviderOrder({ num: '12' }, 0)).toBe(12);
    expect(xtreamProviderOrder({ num: '' }, 4)).toBe(5);
    expect(xtreamProviderOrder({}, 4)).toBe(5);
    expect(xtreamProviderOrder({ num: 'abc' }, 0)).toBe(1);
  });
});
