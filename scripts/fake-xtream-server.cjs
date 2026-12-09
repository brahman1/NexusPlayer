// Local fake Xtream server for device measurements (Android emulator reaches it at 10.0.2.2).
// Usage: node scripts/fake-xtream-server.cjs [scale=1 | catalog.json] [port=8099]
// Accepts only the test account bench / bench-local; serves the deterministic synthetic catalog, or a
// real catalog saved earlier (lists keyed liveCategories, liveStreams, vodCategories, ...) to replay it
// without the provider's account.
// Pictures: with the files of scripts/make-test-media.cjs, every live, movie and series address plays a
// test card (live as .ts, .m3u8 or without extension). Failures and the account are set while it runs:
//   /__test/fail?live=12,13&formats=ts&mode=hang   these channels (or `all`) fail: 404, or never answer;
//                                                   what they were sending is cut
//   /__test/fail?live=12&formats=ts&mode=stall      what they are sending freezes, the connection kept open
//                                                   (a provider's frozen stream: no error, no picture);
//                                                   new requests for them never answer
//   /__test/fail?vod=2252956                        these movies or episodes (or `all`) answer 404
//   /__test/account?exp_days=5&max=1&status=Expired&active=1  what the account call answers
//   /__test/stats   media connections opened, the most open at once, movie details asked and the
//                   shortest gap between two of them                         /__test/reset
// Movie details (`get_vod_info`) are made up from the movie list: test data, not the provider's.
// /bench.m3u: the Live list as an M3U playlist, written as providers write theirs (tvg-id, tvg-name, tvg-logo,
// group-title, url-tvg to this server's guide), to measure the M3U import and refresh.
const http = require('node:http');
const { catalog } = require('./synthetic-xtream-catalog.cjs');
const [scale = '1', port = '8099'] = process.argv.slice(2);
// The saver kept each item's original payload beside it: the provider never sends that field.
const saved = (file) => JSON.parse(require('node:fs').readFileSync(file, 'utf8'), (key, value) => (key === 'rawPayload' ? undefined : value));
const data = scale.endsWith('.json') ? saved(scale) : catalog(Number(scale));
// FAKE_ARCHIVE_DAYS=3: every channel announces that many days of replay (tv_archive), to test it on any channel.
const archiveDays = Number(process.env.FAKE_ARCHIVE_DAYS ?? 0);
// FAKE_CORS=1: answers a browser on another origin (the TV web app tried in a desktop browser). A TV app is not held to it.
const cors = process.env.FAKE_CORS === '1';
// Event channels (« Matchs du jour »), renamed with the time the server starts as providers rename theirs each day:
// one match on air in French, Arabic and Spanish (three names, one card), one later between teams the app's list does
// not know, and an empty slot. Made-up matches, for manual tests; only the synthetic catalog gets them.
if (!scale.endsWith('.json')) {
  const pad = (value) => String(value).padStart(2, '0');
  const at = (minutes) => { const date = new Date(Date.now() + minutes * 60_000); return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} | ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} (GMT)`; };
  const groups = { FR: 'FR| PPV EVENTS', AR: 'AR| PPV EVENTS', ES: 'ES| PPV EVENTS', EN: 'UK| PPV EVENTS' };
  Object.entries(groups).forEach(([code, name], index) => data.liveCategories.push({ category_id: String(990000 + index), category_name: name, parent_id: 0 }));
  const category = (code) => String(990000 + Object.keys(groups).indexOf(code));
  [
    ['FR', `Live | PSG vs. OM | Ligue 1 | ${at(-30)} | 8K EXCLUSIVE | FR: SOCCER PPV 1`],
    ['AR', `Live | باريس سان جيرمان - مرسيليا | ${at(-30)} | AR: SOCCER PPV 1`],
    ['ES', `Live | Paris SG vs. Marseille | Ligue 1 | ${at(-25)} | ES: SOCCER PPV 1`],
    ['EN', `Next | Northbridge Rovers vs. Eastvale United | County Cup | ${at(150)} | UK: SOCCER PPV 2`],
    ['FR', 'NO EVENT STREAMING NOW - | 8K EXCLUSIVE | FR: SOCCER PPV 9'],
  ].forEach(([code, name], index) => data.liveStreams.push({ num: data.liveStreams.length + 1, stream_id: 980000 + index, name, stream_type: 'live', stream_icon: '', epg_channel_id: '', category_id: category(code), tv_archive: 0, tv_archive_duration: 0 }));
}
if (archiveDays > 0) for (const item of data.liveStreams) Object.assign(item, { tv_archive: 1, tv_archive_duration: archiveDays });
const bodies = {
  get_live_categories: data.liveCategories, get_live_streams: data.liveStreams,
  get_vod_categories: data.vodCategories, get_vod_streams: data.vodStreams,
  get_series_categories: data.seriesCategories, get_series: data.series,
};
const cache = new Map(Object.entries(bodies).map(([action, body]) => [action, Buffer.from(JSON.stringify(body))]));
// A guide like a provider's: every channel id of the catalog, from yesterday to six days ahead, written
// as it is sent (a real one weighs hundreds of megabytes).
const guideIds = [...new Set(data.liveStreams.map((item) => item.epg_channel_id).filter(Boolean))];
// Sports channels show matches, named as guides name them, so the home row of matches has something to offer.
const SPORTS_GUIDE = /SPORT|BEIN|DAZN|EQUIPE|FOOT/i;
const FIXTURES = ['Ligue 1 : PSG - OM', 'Premier League : Arsenal - Chelsea', 'Liga : Real Madrid - FC Barcelone', 'NBA : Lakers - Celtics',
  'Ligue des champions : Inter - Bayern Munich', 'Serie A : Juventus - AC Milan', 'Ligue 1 : Lyon - Lens', 'Top 14 : Toulouse - La Rochelle',
  'Bundesliga : Dortmund - Leipzig', 'Ligue 1 : Monaco - Nice', 'ATP Finals : Sinner - Alcaraz', 'Premier League : Liverpool - Manchester City'];
const xmltvTime = (time) => new Date(time).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
const escapeXml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
async function sendGuide(response) {
  response.writeHead(200, { 'content-type': 'application/xml; charset=utf-8' });
  const write = (text) => (response.write(text) ? Promise.resolve() : new Promise((resolve) => response.once('drain', resolve)));
  await write('<?xml version="1.0" encoding="UTF-8"?>\n<tv generator-info-name="fake-xtream">\n');
  for (const id of guideIds) await write(`<channel id="${escapeXml(id)}"><display-name>${escapeXml(id)}</display-name></channel>\n`);
  const day = 24 * 60 * 60 * 1000;
  const first = Math.floor(Date.now() / day) * day - day;
  for (let index = 0; index < guideIds.length; index++) {
    const id = escapeXml(guideIds[index]);
    let parts = [];
    for (let start = first, slot = 0; start < first + 7 * day; slot++) {
      const length = [30, 45, 60, 90, 120][(index + slot) % 5] * 60 * 1000;
      const match = SPORTS_GUIDE.test(guideIds[index]) && length >= 90 * 60 * 1000 ? FIXTURES[(index * 7 + slot) % FIXTURES.length] : null;
      const title = match ?? `Programme ${slot % 97} de ${id}`;
      parts.push(`<programme start="${xmltvTime(start)}" stop="${xmltvTime(start + length)}" channel="${id}"><title lang="fr">${escapeXml(title)}</title><desc lang="fr">Résumé du programme ${slot} : une description de taille habituelle pour un guide de fournisseur, avec quelques détails.</desc><category lang="fr">${match ? 'Sport' : 'Divertissement'}</category></programme>\n`);
      start += length;
    }
    await write(parts.join(''));
  }
  response.end('</tv>\n');
}
const media = require('node:path').resolve(__dirname, '..', '.tmp-tests', 'media');
const fsx = require('node:fs');
const test = { live: new Set(), vod: new Set(), formats: new Set(), mode: '404', account: {}, opened: 0, open: 0, mostOpen: 0, details: 0, lastDetailsAt: 0, shortestGap: null };
const resetTest = () => Object.assign(test, { live: new Set(), vod: new Set(), formats: new Set(), mode: '404', account: {}, opened: 0, open: 0, mostOpen: 0, details: 0, lastDetailsAt: 0, shortestGap: null });
const movies = new Map(data.vodStreams.map((item) => [String(item.stream_id), item]));
const GENRES = ['Action', 'Comédie', 'Drame', 'Thriller', 'Animation', 'Documentaire', 'Science-Fiction', 'Horreur', 'Romance', 'Aventure'];
/** Details like a provider's `get_vod_info`, made up from the movie list. */
function vodInfo(id) {
  const movie = movies.get(String(id));
  if (!movie) return { info: [], movie_data: {} };
  const seed = Number(movie.stream_id) || 0;
  const minutes = 80 + (seed % 70);
  const year = /\((\d{4})\)/.exec(movie.name)?.[1];
  return {
    info: {
      name: movie.name, plot: `Synopsis de test pour « ${movie.name} ».`, genre: `${GENRES[seed % GENRES.length]}, ${GENRES[(seed >> 3) % GENRES.length]}`,
      cast: `Acteur ${seed % 97}, Actrice ${seed % 89}, Acteur ${seed % 83}`, director: `Réalisatrice ${seed % 61}`,
      duration_secs: minutes * 60, duration: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00`,
      releasedate: year ? `${year}-06-01` : '', rating: movie.rating ?? '', backdrop_path: [], country: 'France',
    },
    movie_data: { stream_id: movie.stream_id, name: movie.name, container_extension: movie.container_extension },
  };
}
function accountBody() {
  const { exp_days = '300', max = '1', status = 'Active', active } = test.account;
  const now = Math.floor(Date.now() / 1000);
  return { user_info: { auth: 1, status, username: 'bench', exp_date: exp_days === 'null' ? null : String(now + Number(exp_days) * 86400), is_trial: '0', active_cons: active ?? String(test.open), max_connections: max, created_at: String(now - 30 * 86400) },
    server_info: { url: 'localhost', port, timezone: 'Europe/Paris', timestamp_now: now, time_now: new Date().toISOString().slice(0, 19).replace('T', ' ') } };
}
// Live responses being sent, by channel id: a channel put out of order also loses its open streams.
const liveOpen = new Map();
/** Sends a file, whole or the range asked for, and counts it as a media connection while it is open. */
function sendFile(request, response, file, type, liveId) {
  if (!fsx.existsSync(file)) { response.writeHead(404); return response.end(); }
  const size = fsx.statSync(file).size;
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
  const start = range && range[1] ? Number(range[1]) : 0;
  const end = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) { response.writeHead(416, { 'content-range': `bytes */${size}` }); return response.end(); }
  response.writeHead(range ? 206 : 200, { 'content-type': type, 'content-length': end - start + 1, 'accept-ranges': 'bytes', ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) });
  test.opened++; test.open++; test.mostOpen = Math.max(test.mostOpen, test.open);
  let closed = false;
  const close = () => { if (!closed) { closed = true; test.open--; } };
  response.on('close', close);
  if (liveId) {
    if (!liveOpen.has(liveId)) liveOpen.set(liveId, new Set());
    liveOpen.get(liveId).add(response);
    response.on('close', () => liveOpen.get(liveId)?.delete(response));
  }
  if (request.method === 'HEAD') return response.end();
  const source = fsx.createReadStream(file, { start, end });
  // Kept to freeze it in place (mode=stall): the viewer's connection stays open with nothing new on it.
  response.liveSource = source;
  source.pipe(response);
}
function serveMedia(request, response, url) {
  const live = /^\/live\/bench\/bench-local\/(\d+)(?:\.(ts|m3u8))?$/.exec(url.pathname);
  if (live) {
    const format = live[2] ?? 'none';
    if ((test.live.has('all') || test.live.has(live[1])) && (!test.formats.size || test.formats.has(format))) {
      console.log(`${new Date().toISOString()} live ${live[1]} ${format} -> ${test.mode}`);
      if (test.mode === 'hang' || test.mode === 'stall') return true;
      response.writeHead(404); response.end(); return true;
    }
    console.log(`${new Date().toISOString()} live ${live[1]} ${format}`);
    if (format === 'm3u8') sendFile(request, response, `${media}/hls/live.m3u8`, 'application/vnd.apple.mpegurl', live[1]);
    else sendFile(request, response, `${media}/live.ts`, 'video/mp2t', live[1]);
    return true;
  }
  // Replay: /timeshift/<user>/<password>/<minutes>/<YYYY-MM-DD:HH-MM>/<stream>.ts, answered with the live sample.
  const replay = /^\/timeshift\/bench\/bench-local\/(\d+)\/(\d{4}-\d{2}-\d{2}:\d{2}-\d{2})\/(\d+)\.ts$/.exec(url.pathname);
  if (replay) {
    console.log(`${new Date().toISOString()} timeshift ${replay[3]} from ${replay[2]} for ${replay[1]} min`);
    sendFile(request, response, `${media}/live.ts`, 'video/mp2t', replay[3]); return true;
  }
  const part = /^\/live\/bench\/bench-local\/(part\d+\.ts)$/.exec(url.pathname);
  if (part) { sendFile(request, response, `${media}/hls/${part[1]}`, 'video/mp2t'); return true; }
  const vod = /^\/(movie|series)\/bench\/bench-local\/(\d+)(\.[\w-]+)?$/.exec(url.pathname);
  if (vod) {
    const failed = test.vod.has('all') || test.vod.has(vod[2]);
    console.log(`${new Date().toISOString()} ${vod[1]} ${vod[2]}${failed ? ' -> 404' : ''}`);
    if (failed) { response.writeHead(404); response.end(); return true; }
    sendFile(request, response, `${media}/movie.mp4`, 'video/mp4'); return true;
  }
  return false;
}
function control(response, url) {
  const answer = (body) => { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
  if (url.pathname === '/__test/reset') { resetTest(); return answer({ ok: true }); }
  if (url.pathname === '/__test/stats') return answer({ opened: test.opened, open: test.open, mostOpen: test.mostOpen, details: test.details, shortestGap: test.shortestGap });
  if (url.pathname === '/__test/account') { test.account = Object.fromEntries(url.searchParams); return answer(accountBody()); }
  if (url.pathname === '/__test/fail') {
    const list = (name) => new Set((url.searchParams.get(name) ?? '').split(',').filter(Boolean));
    const mode = url.searchParams.get('mode');
    test.live = list('live'); test.vod = list('vod'); test.formats = list('formats'); test.mode = mode === 'hang' || mode === 'stall' ? mode : '404';
    // Cut what is playing on those channels, like a provider whose stream drops mid-match, or freeze it.
    for (const [id, responses] of liveOpen) if (test.live.has('all') || test.live.has(id)) for (const open of responses) {
      if (test.mode !== 'stall') open.destroy();
      else if (open.liveSource) { open.liveSource.unpipe(open); open.liveSource.pause(); }
    }
    return answer({ live: [...test.live], vod: [...test.vod], formats: [...test.formats], mode: test.mode });
  }
  response.writeHead(404); response.end();
}
let playlist;
function benchPlaylist() {
  if (playlist) return playlist;
  const groups = new Map(data.liveCategories.map((item) => [String(item.category_id), item.category_name]));
  const quoted = (value) => String(value ?? '').replace(/"/g, "'");
  const lines = [`#EXTM3U url-tvg="http://10.0.2.2:${port}/xmltv.php?username=bench&password=bench-local"`];
  for (const item of data.liveStreams) {
    lines.push(`#EXTINF:-1 tvg-id="${quoted(item.epg_channel_id)}" tvg-name="${quoted(item.name)}" tvg-logo="${quoted(item.stream_icon)}" group-title="${quoted(groups.get(String(item.category_id)))}",${item.name}`);
    lines.push(`http://10.0.2.2:${port}/live/bench/bench-local/${item.stream_id}.ts`);
  }
  return (playlist = Buffer.from(`${lines.join('\n')}\n`));
}
http.createServer((request, response) => {
  const url = new URL(request.url, 'http://local');
  if (cors) {
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('access-control-allow-headers', '*');
    response.setHeader('cross-origin-resource-policy', 'cross-origin');
    if (request.method === 'OPTIONS') { response.writeHead(204); return response.end(); }
  }
  const send = (status, body) => { response.writeHead(status, { 'content-type': 'application/json', 'content-length': body.length }); response.end(body); };
  if (url.pathname.startsWith('/__test/')) return control(response, url);
  if (serveMedia(request, response, url)) return;
  if (url.pathname === '/bench.m3u') {
    console.log(`${new Date().toISOString()} m3u`);
    const body = benchPlaylist();
    response.writeHead(200, { 'content-type': 'audio/x-mpegurl; charset=utf-8', 'content-length': body.length });
    return void response.end(body);
  }
  if (url.pathname === '/xmltv.php' && url.searchParams.get('username') === 'bench' && url.searchParams.get('password') === 'bench-local') {
    console.log(`${new Date().toISOString()} xmltv`);
    return void sendGuide(response);
  }
  if (url.pathname !== '/player_api.php') return send(404, Buffer.from('{}'));
  if (url.searchParams.get('username') !== 'bench' || url.searchParams.get('password') !== 'bench-local') return send(200, Buffer.from('{"user_info":{"auth":0}}'));
  const action = url.searchParams.get('action');
  console.log(`${new Date().toISOString()} ${action ?? 'account'}`);
  if (!action) return send(200, Buffer.from(JSON.stringify(accountBody())));
  if (action === 'get_vod_info') {
    const now = Date.now();
    if (test.lastDetailsAt) test.shortestGap = Math.min(test.shortestGap ?? Infinity, now - test.lastDetailsAt);
    test.details++; test.lastDetailsAt = now;
    return send(200, Buffer.from(JSON.stringify(vodInfo(url.searchParams.get('vod_id')))));
  }
  const body = cache.get(action);
  return body ? send(200, body) : send(200, Buffer.from('[]'));
}).listen(Number(port), '127.0.0.1', () => console.log(`Fake Xtream on http://127.0.0.1:${port} (scale ${scale}; ${[...cache.values()].reduce((n, b) => n + b.length, 0) >> 20} MB)`));
