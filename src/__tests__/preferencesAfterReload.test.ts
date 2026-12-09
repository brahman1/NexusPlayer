import { migrate, openSqlite, sqliteConnection, type Sqlite } from '../testSupport/sqliteConnection';
import { AggregationRepository } from '../repositories/AggregationRepository';
import { SQLiteChannelRepository } from '../repositories/SQLiteChannelRepository';
import { storeXtreamLiveSource, storeXtreamSection, finishXtreamStagedImport } from '../repositories/XtreamImportRepository';
import { syncXtreamCatalog } from '../repositories/XtreamSyncRepository';
import type { XtreamCatalog } from '../services/xtreamClient';

// What the viewer set (favorites, hidden groups and titles, renamed groups, the channel order) belongs to
// the viewer: a list downloaded again, the same or changed, never brings any of it back.
let mockDatabase: unknown;
jest.mock('../storage/database', () => ({ getDatabase: async () => mockDatabase }));
jest.mock('../storage/catalogParental', () => ({ catalogParental: { allowed: () => false } }));
jest.mock('../services/perfMarkers', () => ({ perfMark: jest.fn() }));
jest.mock('../services/catalogInvalidation', () => ({ invalidateCatalogData: jest.fn() }));

const list = (): XtreamCatalog => ({
  liveCategories: [{ category_id: '1', category_name: 'FR| Sport' }, { category_id: '2', category_name: 'FR| Info' }],
  liveStreams: [
    { stream_id: 1, num: 1, name: 'FR| beIN Sports 1 HD', category_id: '1' },
    { stream_id: 2, num: 2, name: 'FR| RMC Sport 1', category_id: '1' },
    { stream_id: 3, num: 3, name: 'FR| France 24', category_id: '2' },
    { stream_id: 4, num: 4, name: 'FR| BFM TV', category_id: '2' },
  ] as XtreamCatalog['liveStreams'],
  vodCategories: [{ category_id: '5', category_name: 'FR| Films Action' }],
  vodStreams: [
    { stream_id: 10, name: 'FR| Heat (1995)', category_id: '5', container_extension: 'mkv' },
    { stream_id: 11, name: 'FR| Ronin (1998)', category_id: '5', container_extension: 'mkv' },
    { stream_id: 12, name: 'FR| Collateral (2004)', category_id: '5', container_extension: 'mkv' },
  ] as XtreamCatalog['vodStreams'],
  seriesCategories: [{ category_id: '7', category_name: 'FR| Séries Drame' }],
  series: [{ series_id: 20, name: 'FR| The Wire', category_id: '7' }] as XtreamCatalog['series'],
});

let db: Sqlite;
let aggregation: AggregationRepository;
beforeEach(() => {
  db = openSqlite(':memory:', true);
  migrate(db);
  mockDatabase = sqliteConnection(db);
  aggregation = new AggregationRepository();
});
afterEach(() => db.close());

const all = <T,>(sql: string, ...params: unknown[]) => db.prepare(sql).all(...params) as T[];
const one = <T,>(sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) as T;
const id = (table: string, name: string) => one<{ id: string }>(`SELECT id FROM ${table} WHERE name = ?`, name).id;

/** Everything the viewer chose, read back as they would see it. */
function preferences() {
  return {
    favoriteChannels: all<{ name: string }>('SELECT name FROM channels WHERE is_favorite = 1 ORDER BY name').map(row => row.name),
    favoriteMovies: all<{ name: string }>('SELECT name FROM movies WHERE is_favorite = 1 ORDER BY name').map(row => row.name),
    favoriteTitles: all<{ title: string }>('SELECT c.title FROM canonical_user_state u JOIN canonical_contents c ON c.id = u.canonical_id WHERE u.is_favorite = 1 ORDER BY c.title').map(row => row.title),
    hiddenGroups: all<{ id: string }>('SELECT id FROM canonical_categories WHERE hidden = 1 ORDER BY id').map(row => row.id),
    groups: all('SELECT id, label_fr, merged_into FROM canonical_categories WHERE axis = \'custom\' OR merged_into IS NOT NULL OR label_fr = \'Mes sports\' ORDER BY id'),
    titleChanges: all('SELECT c.title, o.value_json FROM canonical_overrides o JOIN canonical_contents c ON c.id = o.canonical_id ORDER BY c.title'),
    channelOrder: all<{ name: string }>('SELECT name FROM channels ORDER BY provider_order, name').map(row => row.name),
  };
}

it('keeps favorites, hidden groups and titles and the channel order when the list is downloaded again', async () => {
  // The first import, staged as on a TV, then classified.
  const first = list();
  await storeXtreamLiveSource('p', 'Source', 'http://127.0.0.1:8099', 'f', { categories: first.liveCategories, items: first.liveStreams });
  await storeXtreamSection('p', 'vod', { categories: first.vodCategories, items: first.vodStreams });
  await storeXtreamSection('p', 'series', { categories: first.seriesCategories, items: first.series });
  await finishXtreamStagedImport('p', null);
  await aggregation.ensure();

  // The viewer's choices.
  await new SQLiteChannelRepository().setFavorite(id('channels', 'FR| France 24'), true);
  await aggregation.favorite('movie', id('movies', 'FR| Heat (1995)'), true);
  await aggregation.favorite('series', id('series', 'FR| The Wire'), true);
  await aggregation.override('movie', id('movies', 'FR| Ronin (1998)'), { hidden: true });
  await aggregation.override('movie', id('movies', 'FR| Collateral (2004)'), { title: 'Collatéral' });
  const [hidden, renamed, merged] = all<{ id: string }>("SELECT id FROM canonical_categories WHERE axis <> 'custom' AND hidden = 0 ORDER BY id LIMIT 3").map(row => row.id);
  await aggregation.category('hide', hidden!, 'true');
  await aggregation.category('rename', renamed!, 'Mes sports');
  await aggregation.category('create', 'mine', 'Ma sélection');
  await aggregation.category('merge', merged!, 'custom:mine');
  const chosen = preferences();
  expect(chosen.favoriteChannels).toEqual(['FR| France 24']);
  expect(chosen.favoriteMovies).toEqual(['FR| Heat (1995)']);
  expect(chosen.favoriteTitles).toEqual(['Heat', 'The Wire']);
  expect(chosen.hiddenGroups).toContain(hidden);
  expect(chosen.titleChanges).toHaveLength(2);

  // The same list again: nothing moves.
  await syncXtreamCatalog('p', list(), new Map());
  await aggregation.ensure();
  expect(preferences()).toEqual(chosen);

  // A changed list: a channel added at the top, one removed, names written differently, groups renumbered.
  const changed = list();
  changed.liveCategories = [{ category_id: '9', category_name: 'FR| Sport' }, { category_id: '2', category_name: 'FR| INFO' }];
  changed.liveStreams = [
    { stream_id: 5, num: 1, name: 'FR| L’Équipe', category_id: '9' },
    ...changed.liveStreams.filter(stream => stream.stream_id !== 2).map(stream => ({ ...stream, category_id: stream.category_id === '1' ? '9' : stream.category_id })),
  ];
  changed.liveStreams[2] = { ...changed.liveStreams[2]!, name: 'FR| France 24 FHD' };
  changed.vodStreams = changed.vodStreams.map(movie => ({ ...movie, name: `${movie.name} 4K` }));
  await syncXtreamCatalog('p', changed, new Map());
  await aggregation.ensure();
  const after = preferences();
  expect(after.favoriteChannels).toEqual(['FR| France 24 FHD']);
  expect(after.favoriteMovies).toEqual(['FR| Heat (1995) 4K']);
  // The renamed channel is classified again: its favorite now also sits on its identity, nothing else is added.
  expect(after.favoriteTitles).toEqual(['France 24', ...chosen.favoriteTitles]);
  expect(after.hiddenGroups).toEqual(chosen.hiddenGroups);
  expect(after.groups).toEqual(chosen.groups);
  expect(after.titleChanges).toEqual(chosen.titleChanges);
  // The channels kept stay in the same order around the new one.
  expect(after.channelOrder).toEqual(['FR| L’Équipe', 'FR| beIN Sports 1 HD', 'FR| France 24 FHD', 'FR| BFM TV']);
});
