import * as migrations from '../storage/migrations';

type Sqlite = { exec(sql: string): void; close(): void; prepare(sql: string): { get(...params: unknown[]): unknown; all(...params: unknown[]): unknown[]; run(...params: unknown[]): unknown } };
/* eslint-disable @typescript-eslint/no-require-imports */
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite };
/* eslint-enable @typescript-eslint/no-require-imports */

let db: Sqlite;
const clock = (table: string) => (db.prepare(`SELECT value FROM ${table} WHERE id=1`).get() as { value: number }).value;
const live = () => clock('live_presentation_clock');

function title(id: string, kind: string, originKind: string) {
  const now = '2026-12-05T00:00:00Z';
  db.prepare("INSERT INTO canonical_contents(id, kind, title, search_key, metadata_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, '{}', 'unverified', ?, ?)").run(id, kind, id, id, now, now);
  db.prepare("INSERT INTO aggregation_sources(id, playlist_id, origin_kind, origin_id, legacy_kind, legacy_id, canonical_id, raw_json, normalized_json, decision_json, fingerprint) VALUES (?, 'p', ?, ?, ?, ?, ?, '{}', '{}', '{}', '')")
    .run(`src:${id}`, originKind, id, originKind, id, id);
}

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  for (let version = 1; version <= migrations.DATABASE_VERSION; version++) db.exec((migrations as unknown as Record<string, string>)[`migrationV${version}`]!);
  db.prepare("INSERT INTO playlists(id, name, source_kind, created_at, updated_at) VALUES ('p', 'p', 'xtream', 'now', 'now')").run();
  db.prepare("INSERT INTO canonical_categories(id, label_fr, label_en, axis) VALUES ('news', 'Info', 'News', 'genre')").run();
  title('movie', 'movie', 'movie');
  title('channel', 'live', 'channel');
});
afterEach(() => db.close());

describe('live catalog clock', () => {
  it('stays put when a movie is reclassified, so the channel snapshot is kept', () => {
    const before = live(), presentation = clock('aggregation_presentation_clock');
    db.prepare("UPDATE canonical_contents SET metadata_json='{\"genre\":\"Drame\"}' WHERE id='movie'").run();
    db.prepare("INSERT INTO canonical_assignments(canonical_id, category_id, origin, confidence) VALUES ('movie', 'news', 'rule', 80)").run();
    expect(clock('aggregation_presentation_clock')).toBeGreaterThan(presentation);
    expect(live()).toBe(before);
  });

  it('moves when a channel changes identity, genre or availability', () => {
    let before = live();
    db.prepare("UPDATE canonical_contents SET metadata_json='{\"country\":\"FR\"}' WHERE id='channel'").run();
    expect(live()).toBeGreaterThan(before);
    before = live();
    db.prepare("INSERT INTO canonical_assignments(canonical_id, category_id, origin, confidence) VALUES ('channel', 'news', 'rule', 80)").run();
    expect(live()).toBeGreaterThan(before);
    before = live();
    db.prepare("UPDATE aggregation_sources SET available=0 WHERE id='src:channel'").run();
    expect(live()).toBeGreaterThan(before);
  });

  it('leaves batch writes to the aggregation, which moves it once at the end', () => {
    const before = live();
    db.exec('UPDATE aggregation_bulk SET active=1 WHERE id=1');
    db.prepare("UPDATE canonical_contents SET metadata_json='{\"country\":\"DZ\"}' WHERE id='channel'").run();
    db.exec('UPDATE aggregation_bulk SET active=0 WHERE id=1');
    expect(live()).toBe(before);
  });
});

describe('live catalog channel identities', () => {
  it('are read from the narrow index, never from the wide aggregation rows', () => {
    db.exec(migrations.CHANNEL_IDENTITY_INDEX);
    const plan = (db.prepare(`EXPLAIN QUERY PLAN SELECT ch.id, agg.canonical_id FROM channels ch
      LEFT JOIN aggregation_sources agg INDEXED BY aggregation_channel_identity ON agg.origin_kind='channel' AND agg.origin_id=ch.id AND agg.playlist_id=ch.playlist_id
      WHERE ch.id > ? ORDER BY ch.id LIMIT 1024`).all('x') as unknown as { detail: string }[]).map((row) => row.detail).join('\n');
    expect(plan).toContain('COVERING INDEX aggregation_channel_identity');
  });
});
