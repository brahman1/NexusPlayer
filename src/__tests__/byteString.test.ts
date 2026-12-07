import { byteString } from '../utils/byteString';

const NativeTextDecoder = globalThis.TextDecoder;

// A fixed sequence of numbers (mulberry32): the same bytes at each run.
let seed = 11;
const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const characters = new TextEncoder().encode('aé–€🎬');
/** Every byte value, sequences a device meets in guides, broken ones included, then random ones. */
const samples = [
  Uint8Array.from({ length: 256 }, (_, value) => value),
  new TextEncoder().encode('Journal & météo – 20 € · نشرة الأخبار · 新闻 · 🎬𝄞'),
  Uint8Array.from([0xef, 0xbb, 0xbf, 0x41, 0xe2, 0x82, 0x41, 0xf0, 0x9f, 0x8e, 0xc0, 0xaf, 0xed, 0xa0, 0x80, 0xe0, 0x80, 0xf4, 0x90, 0x80, 0x80, 0xf5, 0xff, 0xc3]),
  ...Array.from({ length: 500 }, () => Uint8Array.from({ length: Math.floor(random() * 24) }, () => (random() < 0.5 ? 0x80 + Math.floor(random() * 128) : characters[Math.floor(random() * characters.length)]!))),
];

describe('bytes kept one char each', () => {
  it('keeps every byte as the char of the same code, in pieces of any size', () => {
    const bytes = Uint8Array.from({ length: 10_000 }, (_, at) => (at * 7) % 256);
    const chars = byteString(bytes);
    expect(chars.length).toBe(bytes.length);
    expect([...chars].every((char, at) => char.charCodeAt(0) === bytes[at])).toBe(true);
  });

  it('decodes them as the device does, with expo\'s TextDecoder', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { TextDecoder: ExpoTextDecoder } = require('expo/src/winter/TextDecoder') as { TextDecoder: typeof TextDecoder };
    const decode = jest.spyOn(ExpoTextDecoder.prototype, 'decode');
    globalThis.TextDecoder = ExpoTextDecoder;
    try {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fresh = require('../utils/byteString') as typeof import('../utils/byteString');
        for (const bytes of samples) expect(fresh.utf8Text(fresh.byteString(bytes))).toBe(new NativeTextDecoder('utf-8', { ignoreBOM: true }).decode(bytes));
      });
      expect(decode).toHaveBeenCalled();
    } finally {
      globalThis.TextDecoder = NativeTextDecoder;
      decode.mockRestore();
    }
  });
});
