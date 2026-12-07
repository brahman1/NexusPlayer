/**
 * Bytes kept as text one char per byte (`é` stays `\xC3\xA9`). Decoding a guide of hundreds of megabytes
 * costs a JavaScript loop over every byte on Hermes (expo's TextDecoder, in stream mode or not), though
 * most of it is thrown away: other channels, other days. Markup is ASCII and UTF-8 never puts an ASCII
 * byte inside a multi-byte character, so tags are found at the same places in these chars, wherever the
 * pieces were cut, and only the texts kept are decoded (`utf8Text`).
 */
// Below Hermes' limit on the arguments of one call.
const PIECE = 4096;

/** One char per byte, converted natively (no loop over each byte). */
export function byteString(bytes: Uint8Array) {
  let text = '';
  for (let at = 0; at < bytes.length; at += PIECE) text += String.fromCharCode.apply(null, bytes.subarray(at, at + PIECE) as unknown as number[]);
  return text;
}

const NON_ASCII = /[\x80-\xff]/;
let decoder: TextDecoder | null = null;

/**
 * The text of chars `byteString` kept, the same as decoding the whole guide gives for them: cut next to
 * ASCII markup, a piece decodes alone to the same text (a broken sequence at its end is one U+FFFD
 * either way). Only the guide's start can lose a byte order mark, never a piece of it: `ignoreBOM`.
 */
export function utf8Text(chars: string) {
  if (!NON_ASCII.test(chars)) return chars;
  const bytes = new Uint8Array(chars.length);
  for (let at = 0; at < chars.length; at++) bytes[at] = chars.charCodeAt(at);
  decoder ??= new TextDecoder('utf-8', { ignoreBOM: true });
  return decoder.decode(bytes);
}
