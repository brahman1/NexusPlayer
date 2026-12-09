import { translate } from '../i18n';

/**
 * The server did not answer in time: worth one more try, unlike a refusal or a cancel. `stalled`: no byte came
 * for `idleTimeoutMs` (a response that stopped on the way), rather than the whole deadline running out.
 */
export class HttpTimeoutError extends Error {
  constructor(message: string, readonly stalled = false) { super(message); this.name = 'HttpTimeoutError'; }
}

// The deadline covers the body as well as the initial response headers. A race
// also terminates callers when a platform transport ignores AbortSignal.
export async function withHttpResponse<T>(url: string, consume: (response: Response, progress:()=>void) => Promise<T>, options: { signal?: AbortSignal; timeoutMs?: number; idleTimeoutMs?:number; timeoutMessage?:string; headers?: Record<string, string>; method?: string; body?: string; fetcher?: typeof fetch } = {}): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  let idle:ReturnType<typeof setTimeout>|undefined;
  let expire:(stalled?:boolean)=>void=()=>{};
  let lastActivity=Date.now();
  const progress=()=>{lastActivity=Date.now();};
  const checkIdle=()=>{const remaining=(options.idleTimeoutMs??0)-(Date.now()-lastActivity);if(remaining<=0)expire(true);else idle=setTimeout(checkIdle,remaining);};
  const interrupted = new Promise<never>((_, reject) => {
    cancel = () => { controller.abort(); reject(new Error(translate('Requête annulée.', 'Request canceled.'))); };
    if (options.signal?.aborted) { cancel(); return; }
    options.signal?.addEventListener('abort', cancel, { once: true });
    expire=(stalled=false)=>{
      controller.abort();
      reject(new HttpTimeoutError(options.timeoutMessage??translate('Délai de réponse du serveur dépassé. Réessayez.', 'Server response timed out. Try again.'),stalled));
    };
    timeout = setTimeout(() => expire(), options.timeoutMs ?? 30_000);
    progress();
    if(options.idleTimeoutMs)idle=setTimeout(checkIdle,options.idleTimeoutMs);
  });
  try {
    if (options.signal?.aborted) return await interrupted;
    return await Promise.race([(options.fetcher ?? fetch)(url, { signal: controller.signal, headers: options.headers, method: options.method, body: options.body }).then(response=>{progress();return consume(response,progress);}), interrupted]);
  } finally {
    if (timeout) clearTimeout(timeout);
    clearTimeout(idle);
    if (cancel) options.signal?.removeEventListener('abort', cancel);
  }
}
