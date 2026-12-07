import { migrate, openSqlite, sqliteConnection, type Sqlite } from '../testSupport/sqliteConnection';
import { replayChannel } from '../repositories/replayRepository';

let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));

let db: Sqlite;
beforeEach(() => {
  db = openSqlite();
  migrate(db);
  mockDatabase = sqliteConnection(db);
  const payload = db.prepare("INSERT INTO aggregation_payloads(playlist_id,kind,legacy_id,payload) VALUES('p',?,?,?)");
  payload.run('channel', 'hd', JSON.stringify({ tv_archive: 1, tv_archive_duration: '3' }));
  payload.run('channel', 'fhd', JSON.stringify({ tv_archive: '1', tv_archive_duration: 7 }));
  payload.run('channel', 'sd', JSON.stringify({ tv_archive: 0, tv_archive_duration: 0 }));
  payload.run('movie', 'film', JSON.stringify({ tv_archive: 1, tv_archive_duration: 30 }));
});
afterEach(() => db.close());

describe('replay channel of a station', () => {
  it('picks the version kept longest', async () => {
    expect(await replayChannel(['sd', 'hd', 'fhd'])).toEqual({ channelId: 'fhd', days: 7 });
    expect(await replayChannel(['sd', 'hd'])).toEqual({ channelId: 'hd', days: 3 });
  });

  it('says none without a recording, and reads only channels', async () => {
    expect(await replayChannel(['sd'])).toBeNull();
    expect(await replayChannel(['film'])).toBeNull();
    expect(await replayChannel([])).toBeNull();
  });
});
