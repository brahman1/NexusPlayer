import { withHttpResponse } from '../services/httpRequest';

describe('bounded HTTP operations', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

  it('times out a transport that ignores cancellation', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}));
    const operation = withHttpResponse('https://example.test', async () => 'done', { timeoutMs: 100 });
    const check = expect(operation).rejects.toThrow(/dépassé|timed out/);
    await jest.advanceTimersByTimeAsync(100);
    await check;
    expect((fetcher.mock.calls[0]![1]!.signal as AbortSignal).aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('includes reading the response body in the deadline', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok'));
    const operation = withHttpResponse('https://example.test', () => new Promise(() => {}), { timeoutMs: 50 });
    const check = expect(operation).rejects.toThrow(/dépassé|timed out/);
    await jest.advanceTimersByTimeAsync(50); await check;
  });

  it('cancels before fetching and relays later cancellation', async () => {
    const controller = new AbortController(); controller.abort();
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}));
    await expect(withHttpResponse('https://example.test', async () => '', { signal: controller.signal })).rejects.toThrow(/annulée|canceled/);
    expect(fetcher).not.toHaveBeenCalled();
    const next = new AbortController();
    const operation = withHttpResponse('https://example.test', async () => '', { signal: next.signal });
    const check = expect(operation).rejects.toThrow(/annulée|canceled/);
    next.abort(); await check;
    expect(jest.getTimerCount()).toBe(0);
  });

  it('cleans up the timer on success', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('hello'));
    await expect(withHttpResponse('https://example.test', (response) => response.text())).resolves.toBe('hello');
    expect(jest.getTimerCount()).toBe(0);
  });
  it('keeps an advancing download alive but stops a stalled body',async()=>{
    jest.spyOn(globalThis,'fetch').mockResolvedValue(new Response('ok'));
    let progress=()=>{};
    const operation=withHttpResponse('https://example.test',async(_response,touch)=>{progress=touch;return new Promise(()=>{});},{timeoutMs:1000,idleTimeoutMs:100});
    const check=expect(operation).rejects.toThrow(/dépassé|timed out/);
    await jest.advanceTimersByTimeAsync(80);progress();
    await jest.advanceTimersByTimeAsync(80);progress();
    expect(jest.getTimerCount()).toBe(2);
    await jest.advanceTimersByTimeAsync(100);await check;expect(jest.getTimerCount()).toBe(0);
  });
  it('retains an absolute deadline even if data keeps advancing',async()=>{
    jest.spyOn(globalThis,'fetch').mockResolvedValue(new Response('ok'));
    let progress=()=>{};
    const operation=withHttpResponse('https://example.test',async(_response,touch)=>{progress=touch;return new Promise(()=>{});},{timeoutMs:250,idleTimeoutMs:100});
    const check=expect(operation).rejects.toThrow(/dépassé|timed out/);
    for(let i=0;i<4;i++){await jest.advanceTimersByTimeAsync(60);progress();}
    await jest.advanceTimersByTimeAsync(10);await check;expect(jest.getTimerCount()).toBe(0);
  });
});
