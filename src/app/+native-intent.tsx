// Bound external input before Router/query-string parses it. Do not log links:
// a provider or future authentication redirect may contain credentials.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  if (typeof path !== 'string' || path.length > 4096 || /[\u0000-\u001f\u007f]/.test(path)) return '/';
  try {
    // Built-in decoding is linear and rejects malformed percent/UTF-8 sequences.
    // Keep the ORIGINAL encoding: Router performs the actual decoding once.
    decodeURIComponent(path);
    return path;
  } catch { return '/'; }
}
