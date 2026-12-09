import { byteString, utf8Text } from '../utils/byteString';

export type ParsedXmltvProgramme = {
  channelTvgId: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
};

/** Programmes kept by a stream: those of wanted channels that end at `from` or later and start at `to` or earlier. */
export type XmltvFilter = { wanted: (channelTvgId: string) => boolean; window?: { from: string; to: string } };

const entities: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"' };
const CHANNEL = /\bchannel\s*=\s*["']([^"']+)["']/i;
const START = /\bstart\s*=\s*["']([^"']+)["']/i;
const STOP = /\bstop\s*=\s*["']([^"']+)["']/i;
const TITLE = /<title\b[^>]*>([\s\S]*?)<\/title>/i;
const DESCRIPTION = /<desc\b[^>]*>([\s\S]*?)<\/desc>/i;
const asText = (text: string) => text;

// A reference past the last code point stays as written: it threw, and the whole guide was lost.
const character = (code: number, entity: string) => code <= 0x10ffff ? String.fromCodePoint(code) : `&${entity};`;

function decodeXml(value: string) {
  return value.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (_, entity: string) => {
    if (entity.startsWith('#x')) return character(Number.parseInt(entity.slice(2), 16), entity);
    if (entity.startsWith('#')) return character(Number.parseInt(entity.slice(1), 10), entity);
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

// Channels of a guide share the same hours (`20261207203000 +0100`): each is converted once (a regex
// and a Date) rather than for every programme of every wanted channel.
const DATES_KEPT = 10_000;
const dates = new Map<string, string | null>();
function dateOf(value: string) {
  let date = dates.get(value);
  if (date !== undefined) return date;
  if (dates.size >= DATES_KEPT) dates.clear();
  date = parseXmltvDate(value);
  dates.set(value, date);
  return date;
}

/**
 * `text` turns the matched chars into text (`utf8Text` for chars read from bytes). Channel and times
 * come first: most programmes of a provider guide are of other channels or outside the window, and their
 * title and description are never read.
 */
function programmeFrom(attributes: string, body: string, text: (chars: string) => string, filter?: XmltvFilter): ParsedXmltvProgramme | null {
  const fields = text(attributes);
  const channel = fields.match(CHANNEL)?.[1]?.trim();
  if (!channel) return null;
  const channelTvgId = decodeXml(channel);
  if (filter && !filter.wanted(channelTvgId)) return null;
  const start = fields.match(START)?.[1];
  const stop = fields.match(STOP)?.[1];
  const startsAt = start ? dateOf(start) : null;
  const endsAt = stop ? dateOf(stop) : null;
  if (!startsAt || !endsAt || endsAt <= startsAt) return null;
  if (filter?.window && (endsAt < filter.window.from || startsAt > filter.window.to)) return null;
  const title = body.match(TITLE)?.[1];
  if (!title) return null;
  const description = body.match(DESCRIPTION)?.[1];
  return { channelTvgId, title: decodeXml(text(title)), description: description ? decodeXml(text(description)) : null, startsAt, endsAt };
}

export function parseXmltv(content: string) {
  const programmes: ParsedXmltvProgramme[] = [];
  const pattern = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content))) {
    const programme = programmeFrom(match[1] ?? '', match[2] ?? '', asText);
    if (programme) programmes.push(programme);
  }
  return programmes;
}

/**
 * Reads a guide's UTF-8 bytes piece by piece, cut anywhere: a provider guide can weigh hundreds of
 * megabytes, more than a TV can hold as one string. The bytes stay one char each (`byteString`) until a
 * programme is kept, and `filter` sees its channel and times before its texts are read or decoded.
 */
export function createXmltvStream(filter: XmltvFilter, onProgramme: (programme: ParsedXmltvProgramme) => void) {
  let buffer = '';
  const pattern = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  const opening = /<programme/gi;
  const drain = () => {
    pattern.lastIndex = 0;
    let consumed = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(buffer))) {
      consumed = pattern.lastIndex;
      const programme = programmeFrom(match[1] ?? '', match[2] ?? '', utf8Text, filter);
      if (programme) onProgramme(programme);
    }
    // Keep only what may still become a programme: the channel list before them is never needed. Whatever
    // its case, as the pattern reads `<PROGRAMME`: one cut between two pieces was lost.
    opening.lastIndex = consumed;
    const open = opening.exec(buffer)?.index ?? -1;
    buffer = open >= 0 ? buffer.slice(open) : buffer.slice(Math.max(consumed, buffer.length - 16));
  };
  return {
    push(bytes: Uint8Array) { buffer += byteString(bytes); if (buffer.includes('</programme>')) drain(); },
    end() { drain(); buffer = ''; },
  };
}
