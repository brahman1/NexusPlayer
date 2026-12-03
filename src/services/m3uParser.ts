export type ParsedM3uChannel = {
  rawLine?: string;
  attributes?: Record<string, string>;
  entryKey?: string;
  name: string;
  streamUrl: string;
  groupTitle: string;
  tvgId: string | null;
  tvgName: string | null;
  logoUrl: string | null;
  language: string | null;
  country: string | null;
};

export type M3uParseResult = {
  channels: ParsedM3uChannel[];
  duplicateCount: number;
  ignoredCount: number;
  epgUrls: string[];
};

type PendingMetadata = Omit<ParsedM3uChannel, 'streamUrl'>;

const DEFAULT_GROUP = 'Sans catégorie';

function readAttributes(line: string) {
  'worklet';
  const attributes = new Map<string, string>();
  const pattern = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,]+))/g;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(line))) {
    attributes.set(match[1]!.toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '');
  }

  return attributes;
}

function titleAfterComma(line: string) {
  'worklet';
  let quote: string | null = null;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]!;
    if (character === '"' || character === "'") {
      quote = quote === character ? null : quote ?? character;
    } else if (character === ',' && !quote) {
      return line.slice(index + 1).trim();
    }
  }

  return '';
}

function metadataFromExtinf(line: string): PendingMetadata {
  'worklet';
  const attributes = readAttributes(line);
  const tvgName = attributes.get('tvg-name')?.trim() || null;
  const name = titleAfterComma(line) || tvgName || 'Chaîne sans nom';

  return {
    rawLine: line,
    attributes: Object.fromEntries(attributes),
    name,
    groupTitle: attributes.get('group-title')?.trim() || DEFAULT_GROUP,
    tvgId: attributes.get('tvg-id')?.trim() || null,
    tvgName,
    logoUrl: attributes.get('tvg-logo')?.trim() || null,
    language: attributes.get('tvg-language')?.trim() || attributes.get('language')?.trim() || null,
    country: attributes.get('tvg-country')?.trim() || attributes.get('country')?.trim() || null,
  };
}

function isSupportedStreamUrl(value: string) {
  'worklet';
  if (/[\u0000-\u0020<>"{}|\\^`]/.test(value)) return false;
  const match = value.match(/^https?:\/\/(?:[^\s@/?#]+@)?(?:\[[a-f\d:]+\]|[\p{L}\p{N}._%-]+)(?::(\d{1,5}))?(?:[/?#].*)?$/iu);
  return Boolean(match && (!match[1] || Number(match[1]) <= 65535));
}

function forEachLine(content: string, callback: (line: string, original: string) => void) {
  'worklet';
  let start = 0;

  for (let index = 0; index <= content.length; index += 1) {
    if (index === content.length || content.charCodeAt(index) === 10) {
      const end = index > start && content.charCodeAt(index - 1) === 13 ? index - 1 : index;
      const original = content.slice(start, end);
      callback(original.trim(), original);
      start = index + 1;
    }
  }
}

export function parseM3u(content: string): M3uParseResult {
  'worklet';
  const channels: ParsedM3uChannel[] = [];
  const streamUrls = new Set<string>();
  const entries = new Set<string>();
  let pending: PendingMetadata | null = null;
  let duplicateCount = 0;
  let ignoredCount = 0;
  const epgUrls: string[] = [];

  forEachLine(content.replace(/^\uFEFF/, ''), (line, original) => {
    if (!line) return;

    if (line.startsWith('#EXTM3U')) {
      const attributes = readAttributes(line);
      const raw = attributes.get('x-tvg-url') || attributes.get('url-tvg');
      if (raw) {
        for (const candidate of raw.split(',').map((value) => value.trim())) {
          if (isSupportedStreamUrl(candidate) && !epgUrls.includes(candidate)) epgUrls.push(candidate);
        }
      }
      return;
    }

    if (line.startsWith('#EXTINF:')) {
      if (pending) ignoredCount += 1;
      pending = metadataFromExtinf(line);
      pending.rawLine = original;
      return;
    }

    if (line.startsWith('#')) return;

    if (!isSupportedStreamUrl(line)) {
      ignoredCount += 1;
      pending = null;
      return;
    }

    const signature = JSON.stringify([line, pending?.name ?? '', pending?.tvgId ?? '', pending?.groupTitle ?? '']);
    if (entries.has(signature)) {
      duplicateCount += 1;
      pending = null;
      return;
    }

    const fallbackName = (() => {
      try {
        const tail = line.replace(/^https?:\/\/[^/?#]+/i, '');
        const pathname = tail.startsWith('/') ? tail.split(/[?#]/)[0]! : '';
        return decodeURIComponent(pathname.split('/').filter(Boolean).pop() || 'Chaîne sans nom');
      } catch {
        return 'Chaîne sans nom';
      }
    })();

    const repeatedUrl = streamUrls.has(line);
    streamUrls.add(line);
    channels.push({
      ...(pending ?? {
        name: fallbackName,
        groupTitle: DEFAULT_GROUP,
        tvgId: null,
        tvgName: null,
        logoUrl: null,
        language: null,
        country: null,
      }),
      streamUrl: line,
      ...(repeatedUrl ? { entryKey: signature } : {}),
    });
    entries.add(signature);
    pending = null;
  });

  if (pending) ignoredCount += 1;

  return { channels, duplicateCount, ignoredCount, epgUrls };
}
