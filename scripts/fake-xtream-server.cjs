// Local fake Xtream server for device measurements (Android emulator reaches it at 10.0.2.2).
// Usage: node scripts/fake-xtream-server.cjs [scale=1 | catalog.json] [port=8099]
// Accepts only the test account bench / bench-local; serves the deterministic synthetic catalog, or a
// real catalog saved earlier (lists keyed liveCategories, liveStreams, vodCategories, ...) to replay it
// without the provider's account.
const http = require('node:http');
const { catalog } = require('./synthetic-xtream-catalog.cjs');
const [scale = '1', port = '8099'] = process.argv.slice(2);
// The saver kept each item's original payload beside it: the provider never sends that field.
const saved = (file) => JSON.parse(require('node:fs').readFileSync(file, 'utf8'), (key, value) => (key === 'rawPayload' ? undefined : value));
const data = scale.endsWith('.json') ? saved(scale) : catalog(Number(scale));
const bodies = {
  get_live_categories: data.liveCategories, get_live_streams: data.liveStreams,
  get_vod_categories: data.vodCategories, get_vod_streams: data.vodStreams,
  get_series_categories: data.seriesCategories, get_series: data.series,
};
const cache = new Map(Object.entries(bodies).map(([action, body]) => [action, Buffer.from(JSON.stringify(body))]));
http.createServer((request, response) => {
  const url = new URL(request.url, 'http://local');
  const send = (status, body) => { response.writeHead(status, { 'content-type': 'application/json', 'content-length': body.length }); response.end(body); };
  if (url.pathname !== '/player_api.php') return send(404, Buffer.from('{}'));
  if (url.searchParams.get('username') !== 'bench' || url.searchParams.get('password') !== 'bench-local') return send(200, Buffer.from('{"user_info":{"auth":0}}'));
  const action = url.searchParams.get('action');
  console.log(`${new Date().toISOString()} ${action ?? 'account'}`);
  if (!action) return send(200, Buffer.from(JSON.stringify({ user_info: { auth: 1, status: 'Active', username: 'bench' }, server_info: { url: 'localhost', port } })));
  const body = cache.get(action);
  return body ? send(200, body) : send(200, Buffer.from('[]'));
}).listen(Number(port), '127.0.0.1', () => console.log(`Fake Xtream on http://127.0.0.1:${port} (scale ${scale}; ${[...cache.values()].reduce((n, b) => n + b.length, 0) >> 20} MB)`));
