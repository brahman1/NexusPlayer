import { HttpTimeoutError } from '../services/httpRequest';
import { setXtreamListDeadlinesForTests } from '../services/xtreamClient';

// A movie list that stops on the way: a real local server takes the request, sends half of the list, then
// goes silent with the connection open (seen twice in seven first imports on the emulator). The Android
// download runs for real down to the Rust reader, here a stand-in that records what it is handed.
const mockReaders: { bytes: number[]; destroyed: boolean }[] = [];
jest.mock('nexus-core', () => ({
  XtreamError: { instanceOf: () => false },
  XtreamError_Tags: {},
  XtreamSectionReader: class {
    private readonly record = { bytes: [] as number[], destroyed: false };
    constructor() { mockReaders.push(this.record); }
    push(chunk: ArrayBuffer) { this.record.bytes.push(...new Uint8Array(chunk)); }
    // The core reads off the JavaScript thread: each piece is awaited.
    async pushAsync(chunk: ArrayBuffer) { for (const byte of new Uint8Array(chunk)) this.record.bytes.push(byte); }
    finish() { return JSON.parse(new TextDecoder().decode(new Uint8Array(this.record.bytes))).length; }
    uniffiDestroy() { this.record.destroyed = true; }
  },
}));
jest.mock('../repositories/XtreamImportRepository', () => ({ storeXtreamSectionFromCore: jest.fn() }));
jest.mock('../repositories/XtreamSyncRepository', () => ({ syncXtreamCatalogFromCore: jest.fn() }));

// The few parts of Node's `http` used here (the app's types leave Node out).
type Events = { on(event: string, listener: (value?: never) => void): unknown };
type ServerResponse = Events & { writeHead(status: number, headers: Record<string, string | number>): void; write(bytes: Uint8Array): boolean; end(body?: Uint8Array | string): void; destroy(): void };
type IncomingMessage = Events & { url?: string; statusCode?: number; headers: Record<string, string>; destroy(): void };
type Server = { listen(port: number, host: string, ready: () => void): void; address(): { port: number }; close(done: () => void): void };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createServer, get } = require('node:http') as {
  createServer(handler: (request: IncomingMessage, response: ServerResponse) => void): Server;
  get(url: string, onResponse: (incoming: IncomingMessage) => void): Events & { destroy(error?: Error): void };
};
const { downloadXtreamSection } = jest.requireActual('../services/xtreamSectionDownload.native') as typeof import('../services/xtreamSectionDownload.native');

const credentials = { username: 'bench', password: 'bench-local' };
const movies = JSON.stringify(Array.from({ length: 2000 }, (_, index) => ({ stream_id: index, name: `Film ${index}`, category_id: '1' })));
const body = new TextEncoder().encode(movies);

/** How each `get_vod_streams` request is answered, in order: `stall` sends half then nothing; `trickle` a byte every 20 ms. */
let plan: ('stall' | 'full' | 'trickle')[] = [];
let listRequests = 0;
let server: Server;
let endpoint = '';
const open = new Set<ServerResponse>();
const timers = new Set<ReturnType<typeof setInterval>>();

function answer(request: IncomingMessage, response: ServerResponse) {
  const action = new URL(request.url ?? '/', 'http://local').searchParams.get('action');
  if (action === 'get_vod_categories') return void response.end('[{"category_id":"1","category_name":"ACTION"}]');
  if (action !== 'get_vod_streams') return void response.end('[]');
  listRequests++;
  const mode = plan.shift() ?? 'full';
  response.writeHead(200, { 'content-type': 'application/json', 'content-length': body.length });
  if (mode === 'full') return void response.end(body);
  open.add(response);
  if (mode === 'stall') return void response.write(body.subarray(0, body.length >> 1));
  let at = 0;
  const timer = setInterval(() => { if (at < body.length - 1) response.write(body.subarray(at, ++at)); }, 20);
  timers.add(timer);
}

/**
 * The app's transport, over a real socket: the body comes as a stream, as with Expo's fetch on Android, and
 * the request's signal closes the connection. (The `fetch` the tests are given does not reach the network.)
 */
function socketFetch(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = get(String(url), (incoming) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const safely = (act: () => void) => { try { act(); } catch { /* already closed */ } };
          incoming.on('data', (chunk?: Uint8Array) => safely(() => controller.enqueue(new Uint8Array(chunk!))));
          incoming.on('end', () => safely(() => controller.close()));
          incoming.on('error', (error?: Error) => safely(() => controller.error(error)));
          incoming.on('aborted', () => safely(() => controller.error(new Error('aborted'))));
        },
        cancel() { incoming.destroy(); },
      });
      resolve(new Response(stream, { status: incoming.statusCode, headers: incoming.headers }));
    });
    request.on('error', reject);
    init?.signal?.addEventListener('abort', () => request.destroy(new Error('aborted')), { once: true });
  });
}

beforeAll(async () => {
  server = createServer(answer);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  setXtreamListDeadlinesForTests(60_000, 300_000);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => {
  mockReaders.length = 0;
  listRequests = 0;
  // A second without a byte, five in all: the app's minute and five minutes, shortened.
  setXtreamListDeadlinesForTests(1000, 5000);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(globalThis, 'fetch').mockImplementation(socketFetch);
});
afterEach(() => {
  for (const timer of timers) clearInterval(timer);
  timers.clear();
  for (const response of open) response.destroy();
  open.clear();
  jest.restoreAllMocks();
});

describe('a movie list that stops on the way', () => {
  it('is read again once, from the first byte, into a new reader; the half-fed one is freed', async () => {
    plan = ['stall', 'full'];
    const started = Date.now();
    const section = await downloadXtreamSection('playlist2_a', endpoint, credentials, 'vod');
    expect(section.count).toBe(2000);
    expect(listRequests).toBe(2);
    expect(Date.now() - started).toBeLessThan(4000);
    const [stalled, fresh] = mockReaders;
    expect(stalled!.bytes.length).toBe(body.length >> 1);
    expect(stalled!.destroyed).toBe(true);
    expect(new TextDecoder().decode(new Uint8Array(fresh!.bytes))).toBe(movies);
    expect(fresh!.destroyed).toBe(false);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('list stalled, read again'));
  });

  it('fails with the import’s own message when it stalls twice, after two attempts and within the deadlines', async () => {
    plan = ['stall', 'stall'];
    const started = Date.now();
    const error = await downloadXtreamSection('playlist2_a', endpoint, credentials, 'vod').then(() => null, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(HttpTimeoutError);
    expect((error as HttpTimeoutError).stalled).toBe(true);
    expect((error as Error).message).toMatch(/Films : import interrompu après une minute sans données/);
    expect(listRequests).toBe(2);
    // Two silences of a second each, plus the time to send: far from the 20 minutes seen on the emulator.
    expect(Date.now() - started).toBeLessThan(4000);
    expect(mockReaders.every((reader) => reader.destroyed)).toBe(true);
  });

  it('is not read again when it keeps coming but takes too long in all', async () => {
    setXtreamListDeadlinesForTests(1000, 1500);
    plan = ['trickle'];
    const error = await downloadXtreamSection('playlist2_a', endpoint, credentials, 'vod').then(() => null, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(HttpTimeoutError);
    expect((error as HttpTimeoutError).stalled).toBe(false);
    expect(listRequests).toBe(1);
  });
});
