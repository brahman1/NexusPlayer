/**
 * What a reseller sends: a link (`get.php?username=…&password=…`, a channel address) or a message with
 * the server, username and password on labelled lines. One field reads all of them, so the viewer
 * pastes what they received instead of telling three fields apart.
 */
export type ProviderLink =
  | { kind: 'xtream'; serverUrl: string; username: string; password: string }
  | { kind: 'm3u'; url: string };

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
// A label followed by ":" or "=", at the start of the text or after a space or a separator, so that a
// message pasted on one line (a TV field drops line breaks) reads the same as one with lines.
const label = (names: string) => new RegExp(`(?:^|[\\s,;|*•>(\\[])(?:${names})\\s*[:=]\\s*([^\\s,;|]+)`, 'i');
const SERVER_LABEL = label('url|host|h[ôo]te|server|serveur|portal|portail|dns|domaine?|domain|lien|link|panel');
const USER_LABEL = label("user ?name|username|user|login|identifiant|utilisateur|nom d['’]utilisateur|usuario");
const PASSWORD_LABEL = label('password|passwd|pass|mot de passe|mdp|pwd|contrase[ñn]a');

const trimUrl = (value: string) => value.replace(/[.,;:!?)\]}>]+$/, '');

function withScheme(value: string) {
  const text = trimUrl(value.trim());
  return /^https?:\/\//i.test(text) ? text : `http://${text}`;
}

function parseUrl(value: string) {
  try {
    const url = new URL(withScheme(value));
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch { return null; }
}

/** The server part of an address: the origin, and the folder before a `.php` page when there is one. */
function serverOf(url: URL) {
  const folder = url.pathname.replace(/\/[^/]*\.php$/i, '').replace(/\/+$/, '');
  return `${url.origin}${/\.php$/i.test(url.pathname) ? folder : ''}`;
}

/** Credentials carried by an address: query parameters, or a channel, film or episode address. */
function credentialsOf(url: URL) {
  const username = url.searchParams.get('username') ?? url.searchParams.get('user');
  const password = url.searchParams.get('password') ?? url.searchParams.get('pass');
  if (username && password) return { serverUrl: serverOf(url), username, password };
  const media = /^(.*?)\/(?:live|movie|series|timeshift)\/([^/]+)\/([^/]+)\/.+$/i.exec(url.pathname);
  if (media) return { serverUrl: `${url.origin}${media[1]}`, username: decodeURIComponent(media[2]!), password: decodeURIComponent(media[3]!) };
  return null;
}

export function readProviderLink(text: string): ProviderLink | null {
  const input = text.trim();
  if (!input) return null;
  const urls = (input.match(URL_PATTERN) ?? []).map((value) => parseUrl(value)).filter((url): url is URL => url !== null);
  for (const url of urls) {
    const found = credentialsOf(url);
    if (found) return { kind: 'xtream', ...found };
  }
  const labelledServer = SERVER_LABEL.exec(input)?.[1];
  const username = USER_LABEL.exec(input)?.[1] ?? '';
  const password = PASSWORD_LABEL.exec(input)?.[1] ?? '';
  const server = labelledServer ? parseUrl(labelledServer) : urls[0] ?? null;
  if (server && (username || password)) {
    const found = credentialsOf(server);
    return found ? { kind: 'xtream', ...found } : { kind: 'xtream', serverUrl: server.origin + server.pathname.replace(/\/+$/, ''), username, password };
  }
  // An address alone: a playlist to download, or a bare server whose username and password are to come.
  const alone = urls[0] ?? (/^[\w.-]+\.[a-z]{2,}(?::\d+)?(?:\/\S*)?$/i.test(input) || /^[\w.-]+:\d+(?:\/\S*)?$/i.test(input) ? parseUrl(input) : null);
  if (!alone) return null;
  const path = alone.pathname.replace(/\/+$/, '');
  if (!path && !alone.search) return { kind: 'xtream', serverUrl: alone.origin, username: '', password: '' };
  return { kind: 'm3u', url: alone.toString() };
}

/** True when the link has all it needs to connect without asking anything more. */
export function isCompleteProviderLink(link: ProviderLink | null): boolean {
  return link !== null && (link.kind === 'm3u' || Boolean(link.serverUrl && link.username && link.password));
}
