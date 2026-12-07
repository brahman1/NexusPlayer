import { createXmltvStream, parseXmltv, parseXmltvDate, type ParsedXmltvProgramme, type XmltvFilter } from '../services/xmltvParser';

describe('XMLTV', () => {
  it('convertit les fuseaux horaires en UTC', () => {
    expect(parseXmltvDate('20260926183000 +0200')).toBe('2026-09-26T16:30:00.000Z');
  });

  it('ignore les programmes invalides et décode les entités', () => {
    const result = parseXmltv(`<?xml version="1.0"?><tv>
      <programme start="20260926183000 +0200" stop="20260926190000 +0200" channel="france2.fr">
        <title lang="fr">Journal &amp; météo</title><desc>Les infos.</desc>
      </programme><programme start="bad" channel="broken"><title>Non</title></programme>
    </tv>`);
    expect(result).toEqual([{ channelTvgId: 'france2.fr', title: 'Journal & météo', description: 'Les infos.', startsAt: '2026-09-26T16:30:00.000Z', endsAt: '2026-09-26T17:00:00.000Z' }]);
  });
});

const hour = 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 7, 12);
const stamp = (time: number) => new Date(time).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
const encoder = new TextEncoder();
/** A guide from text and raw bytes (`[0xe2, 0x82]`: a broken character). */
function guideBytes(...parts: (string | number[])[]) {
  const pieces = parts.map((part) => (typeof part === 'string' ? encoder.encode(part) : Uint8Array.from(part)));
  const bytes = new Uint8Array(pieces.reduce((size, piece) => size + piece.length, 0));
  let at = 0;
  for (const piece of pieces) { bytes.set(piece, at); at += piece.length; }
  return bytes;
}
const opening = (channel: string, start: number, length = hour) => `<programme start="${stamp(start)}" stop="${stamp(start + length)}" channel="${channel}">`;
const window = { from: new Date(now - 3 * hour).toISOString(), to: new Date(now + 48 * hour).toISOString() };
const everyChannel: XmltvFilter = { wanted: () => true };

function streamed(bytes: Uint8Array, filter: XmltvFilter, cuts: number[] = []) {
  const found: ParsedXmltvProgramme[] = [];
  const stream = createXmltvStream(filter, (programme) => found.push(programme));
  let from = 0;
  for (const cut of [...cuts, bytes.length]) { stream.push(bytes.subarray(from, cut)); from = cut; }
  stream.end();
  return found;
}
/** As the guide was read before: decoded by TextDecoder, every programme parsed, then filtered. */
function readBefore(bytes: Uint8Array, filter: XmltvFilter) {
  return parseXmltv(new TextDecoder().decode(bytes)).filter((programme) => filter.wanted(programme.channelTvgId)
    && !(filter.window && (programme.endsAt < filter.window.from || programme.startsAt > filter.window.to)));
}
/** The same programmes for every place a two-piece cut can fall, and for pieces of one byte. */
function expectSameAtEveryCut(bytes: Uint8Array, filter: XmltvFilter) {
  const expected = readBefore(bytes, filter);
  expect(expected.length).toBeGreaterThan(0);
  for (let cut = 0; cut <= bytes.length; cut++) expect(streamed(bytes, filter, [cut])).toEqual(expected);
  expect(streamed(bytes, filter, Array.from({ length: bytes.length }, (_, at) => at))).toEqual(expected);
}

describe('a guide read from its bytes', () => {
  it('decodes characters of 2, 3 and 4 bytes wherever the pieces are cut', () => {
    const bytes = guideBytes('﻿<?xml version="1.0" encoding="UTF-8"?><tv>',
      opening('TF1.fr', now), '<title lang="fr">Journal &amp; météo – 20 €</title><desc>Ciné 🎬 ce soir</desc></programme>\n',
      opening('Ch-é.ar', now), '<title>نشرة الأخبار</title><desc>新闻 · 𝄞</desc></programme>\n',
      opening('M6.fr', now + hour), '<title>﻿Été</title></programme></tv>');
    expectSameAtEveryCut(bytes, everyChannel);
    expect(streamed(bytes, everyChannel).map((programme) => programme.title)).toEqual(['Journal & météo – 20 €', 'نشرة الأخبار', 'Été']);
  });

  it('replaces broken bytes as TextDecoder does, wherever the pieces are cut', () => {
    const bytes = guideBytes('<tv>',
      opening('TF1.fr', now), '<title>A', [0xe2, 0x82], '</title><desc>', [0x80, 0xbf], 'b', [0xc0, 0xaf], 'c', [0xed, 0xa0, 0x80], '</desc></programme>',
      opening('TF1.fr', now + hour), '<title>', [0xf0, 0x9f, 0x8e], ' x ', [0xe0, 0x80], [0xf5, 0xff], 'é', [0xc3], '</title><desc>', [0xef, 0xbb, 0xbf], 'Fin', [0xf4, 0x90, 0x80, 0x80], '</desc></programme>',
      opening('M6.fr', now), '<title>', [0xc2], '<b>gras</b></title></programme></tv>');
    expectSameAtEveryCut(bytes, everyChannel);
    expect(streamed(bytes, everyChannel)[0]?.title).toBe('A�');
  });

  it('decodes random bytes as TextDecoder does', () => {
    // A fixed sequence of numbers (mulberry32): the same guides at each run.
    let seed = 7;
    const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    // Bytes of whole characters and stray bytes of 0x80 and above, which no UTF-8 character starts or ends right.
    const characters = [...'aé €𝄞'];
    const text = () => Array.from({ length: 1 + Math.floor(random() * 12) }, () => (random() < 0.5 ? [0x80 + Math.floor(random() * 128)]
      : [...encoder.encode(characters[Math.floor(random() * characters.length)])])).flat();
    for (let round = 0; round < 300; round++) {
      const bytes = guideBytes('<tv>', opening('TF1.fr', now), '<title>T', text(), '</title><desc>', text(), '</desc></programme>', opening('M6.fr', now), '<title>', text(), 'x</title></programme></tv>');
      const cuts = [Math.floor(random() * bytes.length), Math.floor(random() * bytes.length)].sort((a, b) => a - b);
      expect(streamed(bytes, everyChannel, cuts)).toEqual(readBefore(bytes, everyChannel));
    }
  });

  it('keeps the programmes of wanted channels in the window, as filtering after parsing did', () => {
    const bytes = guideBytes('<tv>',
      opening('TF1.fr', now), '<title>Maintenant</title><desc>Le direct</desc></programme>',
      opening('TF1.fr', now - 4 * hour), '<title>Finit au début de la fenêtre</title></programme>',
      opening('TF1.fr', now - 5 * hour), '<title>Fini avant</title></programme>',
      opening('TF1.fr', now + 48 * hour), '<title>Commence à la fin de la fenêtre</title></programme>',
      opening('TF1.fr', now + 49 * hour), '<title>Trop loin</title></programme>',
      opening('Other.uk', now), '<title>Pas à nous</title></programme>',
      opening('M6.fr', now), '<title> </title></programme>',
      opening('M6.fr', now + hour), '<title></title></programme>',
      opening('M6.fr', now + 2 * hour), '<desc>Sans titre</desc></programme>',
      opening('M6.fr', now + 3 * hour, 0), '<title>Durée nulle</title></programme>',
      '<programme start="bad" stop="bad" channel="M6.fr"><title>Dates invalides</title></programme>',
      `<programme start="${stamp(now)}" stop="${stamp(now + hour)}"><title>Sans chaîne</title></programme></tv>`);
    const filter: XmltvFilter = { wanted: (channel) => channel !== 'Other.uk', window };
    expect(streamed(bytes, filter)).toEqual(readBefore(bytes, filter));
    expect(streamed(bytes, filter).map((programme) => programme.title)).toEqual(['Maintenant', 'Finit au début de la fenêtre', 'Commence à la fin de la fenêtre', '']);
  });

  it('never decodes the texts of programmes outside the window or of other channels', () => {
    const decode = jest.spyOn(TextDecoder.prototype, 'decode');
    try {
      const found = streamed(guideBytes('<tv>', opening('TF1.fr', now), '<title>Journal</title><desc>Le direct</desc></programme>',
        opening('TF1.fr', now + 72 * hour), '<title>Été</title><desc>Après-demain</desc></programme>',
        opening('Other.uk', now), '<title>Météo</title></programme></tv>'), { wanted: (channel) => channel === 'TF1.fr', window });
      expect(found.map((programme) => programme.title)).toEqual(['Journal']);
      expect(decode).not.toHaveBeenCalled();
    } finally {
      decode.mockRestore();
    }
  });
});

describe('a guide with a reference past the last character', () => {
  it('keeps the reference as written and the other programmes', () => {
    const xml = '<tv><programme channel="&#x110000;" start="bad" stop="bad"><title>x</title></programme>'
      + '<programme channel="&#x110000;" start="20261207200000 +0000" stop="20261207210000 +0000"><title>Hors &#1114112;</title></programme>'
      + '<programme channel="TF1.fr" start="20261207200000 +0000" stop="20261207210000 +0000"><title>Ok</title></programme></tv>';
    expect(parseXmltv(xml).map((item) => `${item.channelTvgId} ${item.title}`)).toEqual(['&#x110000; Hors &#1114112;', 'TF1.fr Ok']);
  });
});
