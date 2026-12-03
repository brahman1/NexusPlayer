const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const db = new DatabaseSync(':memory:');
const adapter = {
  getAllAsync: async (sql, ...args) => db.prepare(sql).all(...args),
  getFirstAsync: async (sql, ...args) => db.prepare(sql).get(...args) ?? null,
  runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
  withTransactionAsync: async fn => { db.exec('BEGIN'); try { const result = await fn(); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; } },
};
const modules = new Map();
let metadataResult=null;
function load(file) {
  const filename = path.resolve(__dirname, '..', file);
  if (modules.has(filename)) return modules.get(filename);
  const exports = {}; modules.set(filename, exports);
  const code = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, console, setTimeout, clearTimeout, URL, AbortSignal, __DEV__: false,
    require(request) {
      if (request.includes('storage/database')) return { getDatabase: async () => adapter };
      if (request.includes('storage/catalogParental')) return { catalogParental: { allowed: () => false } };
      if (request.includes('storage/metadataAccess')) return { enrichMetadata: async () => metadataResult??({status:'disabled'}),metadataRequestCount: () => 0 };
      if (request.includes('storage/liveCatalogPreferences')) return { liveCatalogPreferences: {read:()=>({}),revision:()=>0} };
      if (request.includes('catalogInvalidation')) return { invalidateCatalogData() {} };
      if (request.endsWith('/i18n')) return { translate: fr => fr, getAppLanguage: () => 'fr' };
      if (!request.startsWith('.')) throw new Error(`Unmocked external dependency: ${request}`);
      return load(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(filename), request + '.ts')));
    } }, { filename });
  return exports;
}
(async () => {
  const migrations = load('src/storage/migrations.ts');
  for (let i = 1; i <= 14; i++) db.exec(migrations['migrationV' + i]);
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('a','Source A','xtream','now','now'),('b','Source B','m3u-url','now','now');
    INSERT INTO movies(id,playlist_id,name,stream_url,release_year,is_favorite) VALUES('dune84','a','Dune (1984)','xtream://movie/1.mp4',1984,1),('dune21','a','Dune (2021)','xtream://movie/2.mp4',2021,0);
    INSERT INTO watch_progress VALUES('dune84','movie',500,7200,'2026-11-06T00:00:00Z');`);
  for (let i = 15; i <= migrations.DATABASE_VERSION; i++) db.exec(migrations['migrationV' + i]);
  assert.equal(db.prepare('SELECT position_seconds FROM watch_progress').get().position_seconds, 500, 'Additive upgrade preserves progress');
  db.exec(`INSERT INTO categories(id,playlist_id,name,kind) VALUES('films','b','FR | FILMS ACTION 4K','live');
    INSERT INTO channels(id,playlist_id,category_id,name,stream_url) VALUES('oppenheimer','b','films','Oppenheimer.2023.MULTI.2160p','https://private.example/movie/user/secret/42.mp4'),
    ('bb1','b',NULL,'Breaking.Bad.S01E01.FRENCH','https://private.example/series/u/p/1.mp4'),
    ('bb2','b',NULL,'Breaking.Bad.S01E02.FRENCH','https://private.example/series/u/p/2.mp4'),
    ('bb3','b',NULL,'Breaking.Bad.S02E01.FRENCH','https://private.example/series/u/p/3.mp4');`);
  const { AggregationRepository } = load('src/repositories/AggregationRepository.ts');
  const repository = new AggregationRepository();
  const result = await repository.ensure();
  const movies = await repository.catalogPage('movie');
  assert.equal(movies.total, 3);
  assert.equal(movies.items.filter(x => x.name === 'Dune').length, 2, 'Remakes are separate');
  assert.equal(movies.items.find(x => x.name === 'Oppenheimer').year, 2023);
  const series = await repository.catalogPage('series');
  assert.equal(series.total, 1);
  const episodes = db.prepare("SELECT season_number,episode_number FROM canonical_contents WHERE kind='episode' ORDER BY season_number,episode_number").all();
  assert.deepEqual(episodes.map(x => [x.season_number, x.episode_number]), [[1,1],[1,2],[2,1]]);
  assert.equal((await repository.catalogPage('movie', { categoryId: 'action', sourceId: 'b', quality: '4k' })).total, 1);
  db.exec("INSERT INTO channels(id,playlist_id,name,stream_url,language,country) VALUES('tf1hd','b','FR | TF1 HD','https://example.org/1','fr','FR'),('tf1fhd','b','FR | TF1 FHD','https://example.org/2','fr','FR'),('beinarhd','b','AR | beIN Sports 1 HD','https://example.org/3','ar',NULL),('beinar4k','b','AR | beIN Sports 1 4K','https://example.org/4','ar',NULL),('beinfr','b','FR | beIN Sports 1 HD','https://example.org/5','fr','FR')");
  await repository.ensure();
  assert.equal((await repository.sources('channel','tf1hd')).length,2,'Known same national edition groups quality variants without requiring EPG');
  assert.equal((await repository.sources('channel','beinarhd')).length,2,'Arabic variants group without guessing an Arab country');
  assert.equal((await repository.sources('channel','beinfr')).length,1,'French and Arabic editions remain distinct');
  assert.equal((await repository.channelRows({})).length,3);
  db.exec("INSERT INTO channels(id,playlist_id,name,stream_url,tvg_id,country,language) VALUES('bbc-edition-a','b','BBC News HD','https://example.org/bbca','guide-a','GB','en'),('bbc-edition-b','b','BBC News FHD','https://example.org/bbcb','guide-b','GB','en')");
  await repository.ensure();assert.equal((await repository.sources('channel','bbc-edition-a')).length,1);assert.equal((await repository.sources('channel','bbc-edition-b')).length,1,'Conflicting explicit guides prevent an automatic directory merge');
  db.exec("DELETE FROM channels WHERE id IN('bbc-edition-a','bbc-edition-b')");await repository.ensure();
  const identities = db.prepare('SELECT id FROM canonical_contents ORDER BY id').all();
  db.exec("UPDATE movies SET name='Dune UHD (1984)' WHERE id='dune84'");
  await repository.ensure();
  assert.equal(db.prepare('SELECT is_favorite FROM movies WHERE id=?').get('dune84').is_favorite, 1);
  assert.deepEqual(db.prepare('SELECT id FROM canonical_contents ORDER BY id').all(), identities, 'Renaming a persistent source preserves identity');
  const seriesId=series.items[0].id;
  assert.equal((await repository.episodes(seriesId)).length,3);
  const episodeRows=await repository.episodes(seriesId);
  assert.equal((await repository.nextEpisode(episodeRows[0].id)).id,episodeRows[1].id);
  await repository.progress('episode',episodeRows[0].id,120,1800);
  await repository.progress('episode',episodeRows[1].id,500,1800);
  assert.equal((await repository.continuing()).filter(x=>x.mediaKind==='episode').length,1);
  assert.equal((await repository.resumeSeries(seriesId)).id,episodeRows[1].id);
  await repository.favorite('series',seriesId,true);
  await repository.override('series',seriesId,{title:'My Breaking Bad',genres:['drama']});
  assert.equal((await repository.presentation('series',seriesId)).title,'My Breaking Bad');
  db.exec("INSERT INTO categories(id,playlist_id,name,kind) VALUES('renamed-series','b','FR | SERIES DRAMA','live');UPDATE channels SET category_id='renamed-series' WHERE id IN('bb1','bb2','bb3');DELETE FROM channels WHERE id='bb1'");
  await repository.ensure();
  assert.equal((await repository.catalogPage('series')).total,1,'Removing the first episode never hides the remaining series');
  assert.equal((await repository.presentation('series',seriesId)).title,'My Breaking Bad','A renamed folder preserves personal series corrections');
  assert.equal((await repository.episodes(seriesId)).length,2);
  db.exec("INSERT INTO series(id,playlist_id,name) VALUES('series-copy','a','Breaking Bad');INSERT INTO episodes(id,series_id,season_number,episode_number,name,stream_url) VALUES('copy2','series-copy',1,2,'Episode 2','xtream://series/2.mp4'),('copy3','series-copy',2,1,'Episode 1','xtream://series/3.mp4')");
  await repository.ensure();const seriesOriginal=await repository.presentation('series',seriesId),seriesCopy=await repository.presentation('series','series-copy');
  await repository.mergeValidated(seriesCopy.canonicalId,seriesOriginal.canonicalId);
  assert.equal((await repository.episodes(seriesId)).length,2,'Approved series merge combines duplicate known episode coordinates');
  const seriesSource=(await repository.sources('series','series-copy')).find(s=>s.legacyId==='series-copy');
  await repository.splitSource(seriesSource.id);
  assert.notEqual((await repository.presentation('series','series-copy')).canonicalId,seriesOriginal.canonicalId);
  assert.equal((await repository.episodes('series-copy')).length,2,'Separating a provider moves its episode sources into the new series');
  assert.equal((await repository.episodes(seriesId)).length,2);
  // Validate an explicit user merge across providers, state transfer and removal of one source.
  db.exec("INSERT INTO movies(id,playlist_id,name,stream_url,release_year) VALUES('dune-copy','b','Dune (1984) 4K','https://example.org/dune.mp4',1984)");
  await repository.ensure();
  const from=await repository.presentation('movie','dune-copy'),into=await repository.presentation('movie','dune84');
  assert.ok((await repository.proposals('movie','dune-copy')).some(p=>p.canonicalId===into.canonicalId));
  await repository.mergeValidated(from.canonicalId,into.canonicalId);
  assert.equal((await repository.catalogPage('movie')).total,3);
  assert.equal((await repository.sources('movie','dune-copy')).length,2);
  assert.equal((await repository.continuing()).find(x=>x.mediaKind==='movie').positionSeconds,500);
  await repository.override('movie','dune-copy',{title:'My Dune',genres:['action','drama']});
  db.exec("DELETE FROM movies WHERE id='dune84'");await repository.ensure();
  assert.equal((await repository.catalogPage('movie',{favorites:true})).items[0].name,'My Dune');
  assert.equal((await repository.sources('movie','dune-copy')).length,1);
  await repository.override('movie','dune-copy',null);
  const oldIdentity=(await repository.presentation('movie','dune-copy')).canonicalId;
  db.exec("DELETE FROM movies WHERE id='dune-copy';INSERT INTO movies(id,playlist_id,name,stream_url,release_year) VALUES('provider-new-id','b','Dune (1984) 4K','https://example.org/dune.mp4',1984)");
  await repository.ensure();assert.equal((await repository.presentation('movie','provider-new-id')).canonicalId,oldIdentity,'Same source, exact media endpoint, title and year conserve a changed provider ID');
  // A failed batch is rolled back, with user data and the previously usable index intact.
  db.exec("INSERT INTO movies(id,playlist_id,name,stream_url) VALUES('rollback','b','Rollback fixture','https://example.org/r.mp4');CREATE TRIGGER fail_aggregation BEFORE INSERT ON canonical_contents WHEN NEW.title='Rollback fixture' BEGIN SELECT RAISE(ABORT,'injected failure');END");
  await assert.rejects(repository.ensure(),/injected failure/);
  assert.equal(await repository.ready(),true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM canonical_contents WHERE title='Rollback fixture'").get().n,0);
  db.exec('DROP TRIGGER fail_aggregation');await repository.ensure();
  assert.equal((await repository.presentation('movie','provider-new-id')).isFavorite,1);
  metadataResult={status:'verified',kind:'movie',externalId:'991',reasons:['mocked-verified-resource'],metadata:{title:'Dune',year:1984,genres:[{id:878}],posterPath:'/fixture.jpg',adult:false}};
  assert.equal((await repository.enrich('movie','provider-new-id','en-US')).status,'verified');
  db.exec("UPDATE movies SET name='Dune REMUX (1984)' WHERE id='provider-new-id'");await repository.ensure();
  assert.equal((await repository.presentation('movie','provider-new-id')).title,'Dune','Verified title survives provider renames');
  await repository.override('movie','provider-new-id',{genres:['action']});
  assert.deepEqual(Array.from((await repository.details('movie','provider-new-id')).genres),['action'],'Manual genre override takes precedence over verified external genres');
  await repository.override('movie','provider-new-id',null);
  assert.ok((await repository.details('movie','provider-new-id')).genres.includes('scifi'),'Restoring automatic classification restores verified genres');
  metadataResult=null;
  await repository.progress('episode',episodeRows[1].id,null,null);
  assert.equal((await repository.continuing()).filter(x=>x.mediaKind==='episode'&&x.title==='My Breaking Bad').length,0,'A completed latest episode must not resurrect an older unfinished one');
  assert.equal((await repository.presentation('movie','dune-copy')).title,'Dune');
  // Same supplier ID, different remake: never transfer the old favorite/progress.
  const beforeReuse=(await repository.presentation('movie','dune21')).canonicalId;
  await repository.favorite('movie','dune21',true);await repository.progress('movie','dune21',120,7200);
  db.exec("UPDATE movies SET name='Dune (1984)',release_year=1984 WHERE id='dune21'");await repository.ensure();
  assert.notEqual((await repository.presentation('movie','dune21')).canonicalId,beforeReuse);
  assert.equal((await repository.presentation('movie','dune21')).isFavorite,0);
  assert.equal(db.prepare('SELECT position FROM canonical_user_state WHERE canonical_id=?').get(beforeReuse).position,120);
  // Hidden corrections are reversible and survive a source refresh.
  await repository.override('movie','dune-copy',{hidden:true});
  assert.equal((await repository.catalogPage('movie',{hidden:true})).total,1);
  assert.ok(!(await repository.catalogPage('movie')).items.some(x=>x.name==='My Dune'));
  await repository.override('movie','dune-copy',null);
  db.exec("INSERT INTO categories(id,playlist_id,name,kind) VALUES('adult','b','XXX','movie');INSERT INTO movies(id,playlist_id,category_id,name,stream_url) VALUES('adult-item','b','adult','Private film','https://example.org/private.mp4')");
  await repository.ensure();assert.equal(await repository.canPlay('movie','adult-item'),false);assert.ok(!(await repository.catalogPage('movie')).items.some(x=>x.id==='adult-item'));
  // Transaction interruption rolls back changes; a restarted job resumes its checkpoint.
  db.exec("UPDATE aggregation_jobs SET status='running',cursor='' WHERE id=1");
  await repository.ensure();assert.equal(db.prepare('SELECT status FROM aggregation_jobs').get().status,'ready');
  const report = JSON.stringify(await repository.qualityReport());
  assert.doesNotMatch(report, /private\.example|secret|username|password|xtream:\/\//);
  assert.equal((await repository.ensure()).complete, true);
  // A genre read on opening (get_vod_info) classifies the identity at once and replaces `other`.
  const opened = db.prepare("SELECT canonical_id FROM aggregation_sources WHERE legacy_kind='movie' AND legacy_id='dune21'").get().canonical_id;
  db.prepare("INSERT OR IGNORE INTO canonical_assignments VALUES(?,'other','folder',60)").run(opened);
  await repository.applyProviderGenre('movie', 'dune21', 'Ciencia ficción / Aventura');
  const assigned = db.prepare('SELECT category_id FROM canonical_assignments WHERE canonical_id=? ORDER BY category_id').all(opened).map(r => r.category_id);
  assert.ok(assigned.includes('scifi') && assigned.includes('adventure') && !assigned.includes('other'), assigned.join());
  console.log('Aggregation SQLite OK: V14→15 preserves state, separate remakes, M3U movies and series, multi-axis filtering, rename, privacy.');
  const size = Math.max(1000, Math.min(50000, Number(process.argv[2]) || 1000));
  const raw = Array.from({ length: size }, (_, i) => ({ sourceId: String(i),playlistId:'synthetic',legacyKind:'movie',legacyId:String(i),providerId:String(i),sourceKind:'xtream',name:`Fixture ${i}.2023.MULTI.2160p`,category:'Action / Thriller',payload:{} }));
  const { processBatch } = load('src/aggregation/pipeline.ts');
  const { aggregationRules } = load('src/aggregation/rules.ts');
  const before = process.memoryUsage().heapUsed, started = performance.now();
  const normalized = processBatch(raw, aggregationRules).contents;
  assert.equal(normalized.length, size);
  assert.ok(normalized.every(x => x.year === 2023 && x.kind === 'movie' && x.genres.includes('action')));
  const normalizationMs=Math.round(performance.now()-started);
  const memory=process.memoryUsage().heapUsed-before;
  db.exec("INSERT INTO playlists(id,name,source_kind,created_at,updated_at) VALUES('large','Large synthetic','xtream','now','now')");
  const insert=db.prepare('INSERT INTO movies(id,playlist_id,name,stream_url,release_year,genre) VALUES(?,?,?,?,?,?)');
  db.exec('BEGIN');for(let i=0;i<size;i++)insert.run('large-'+i,'large',`Fixture ${i}.2023.MULTI.2160p`,'xtream://movie/'+i+'.mp4',2023,'Action / Thriller');db.exec('COMMIT');
  const indexed=await repository.ensure();
  const overviewAt=performance.now();await repository.catalogOverview('movie','en');const overviewMs=Math.round(performance.now()-overviewAt);
  const restoreAt=performance.now();await repository.catalogOverview('movie','en');const restoreMs=Math.round(performance.now()-restoreAt);
  db.exec("UPDATE movies SET name='Fixture 1.2023.1080p' WHERE id='large-1'");const incremental=await repository.ensure();
  assert.equal(incremental.processed,1);assert.ok(incremental.unchanged>=size-1);
  assert.ok((await repository.catalogPage('movie',{categoryId:'action',quality:'4k'})).total>=size-1);
  const {referenceFixtures,fixtureRaw}=load('src/aggregation/referenceFixtures.ts');
  const identityDecisions=load('src/aggregation/matchingReference.ts').matchingReferenceMetrics();
  assert.equal(identityDecisions.falseGroupings,0);
  let identificationCorrect=0,classificationCorrect=0,trueAssignments=0,falseAssignments=0,missingAssignments=0;
  for(const fixture of referenceFixtures){const value=processBatch([fixtureRaw(fixture.input)],aggregationRules).contents[0];const {genre,genres,...expected}=fixture.expected;const wanted=genres??[genre];if(Object.entries(expected).every(([k,v])=>value[k]===v))identificationCorrect++;if(value.genres.length===wanted.length&&value.genres.every(g=>wanted.includes(g)))classificationCorrect++;trueAssignments+=value.genres.filter(g=>wanted.includes(g)).length;falseAssignments+=value.genres.filter(g=>!wanted.includes(g)).length;missingAssignments+=wanted.filter(g=>!value.genres.includes(g)).length;}
  const benchmark = { fixture: 'hand-labeled-synthetic-not-real-playlist-accuracy', count: size, normalizationMs,
    classification:{samples:referenceFixtures.length,identificationCorrect,classificationCorrect,trueAssignments,falseAssignments,missingAssignments,precision:trueAssignments/(trueAssignments+falseAssignments),recall:trueAssignments/(trueAssignments+missingAssignments),realWorldValidated:false,enrichmentCoverage:0,identityDecisions},
    heapDeltaBytes:memory,fullIndex:indexed,incremental,overviewMs,restoreMs,
    heapDeltaBytes: process.memoryUsage().heapUsed - before, externalRequests:0, initialIndex:result };
  mkdirSync(path.resolve(__dirname,'../.tmp-tests'),{recursive:true});
  writeFileSync(path.resolve(__dirname,'../.tmp-tests/aggregation-metrics.json'),JSON.stringify(benchmark,null,2));
  console.log(JSON.stringify(benchmark));
  db.close();
})().catch(error => { console.error(error); process.exitCode = 1; });
