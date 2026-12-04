export type ParsedXmltvProgramme = {
  channelTvgId: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
};

const entities: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"' };

function decodeXml(value: string) {
  return value.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (_, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    return entities[entity] ?? `&${entity};`;
  }).replace(/<[^>]+>/g, '').trim();
}

export function parseXmltvDate(value: string) {
  const match = value.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4}|Z)?/);
  if (!match) return null;
  const [, year, month, day, hour, minute, second = '00', zone = '+0000'] = match;
  const offset = zone === 'Z' ? 'Z' : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${offset}`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function programmeFrom(attributes: string, body: string): ParsedXmltvProgramme | null {
  const channel = attributes.match(/\bchannel\s*=\s*["']([^"']+)["']/i)?.[1]?.trim();
  const start = attributes.match(/\bstart\s*=\s*["']([^"']+)["']/i)?.[1];
  const stop = attributes.match(/\bstop\s*=\s*["']([^"']+)["']/i)?.[1];
  const title = body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const description = body.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i)?.[1];
  const startsAt = start ? parseXmltvDate(start) : null;
  const endsAt = stop ? parseXmltvDate(stop) : null;
  if (!channel || !title || !startsAt || !endsAt || endsAt <= startsAt) return null;
  return { channelTvgId: decodeXml(channel), title: decodeXml(title), description: description ? decodeXml(description) : null, startsAt, endsAt };
}

export function parseXmltv(content: string) {
  const programmes: ParsedXmltvProgramme[] = [];
  const pattern = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content))) {
    const programme = programmeFrom(match[1] ?? '', match[2] ?? '');
    if (programme) programmes.push(programme);
  }
  return programmes;
}

/**
 * Reads a guide piece by piece: a provider guide can weigh hundreds of megabytes, more than a TV can
 * hold as one string. `wanted` sees the channel id first, so programmes of other channels cost no parsing.
 */
export function createXmltvStream(wanted: (channelTvgId: string) => boolean, onProgramme: (programme: ParsedXmltvProgramme) => void) {
  let buffer = '';
  const pattern = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  const channelOf = (attributes: string) => decodeXml(attributes.match(/\bchannel\s*=\s*["']([^"']+)["']/i)?.[1]?.trim() ?? '');
  const drain = () => {
    pattern.lastIndex = 0;
    let consumed = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(buffer))) {
      consumed = pattern.lastIndex;
      const attributes = match[1] ?? '';
      if (!wanted(channelOf(attributes))) continue;
      const programme = programmeFrom(attributes, match[2] ?? '');
      if (programme) onProgramme(programme);
    }
    // Keep only what may still become a programme: the channel list before them is never needed.
    const open = buffer.indexOf('<programme', consumed);
    buffer = open >= 0 ? buffer.slice(open) : buffer.slice(Math.max(consumed, buffer.length - 16));
  };
  return {
    push(text: string) { buffer += text; if (buffer.includes('</programme>')) drain(); },
    end() { drain(); buffer = ''; },
  };
}
