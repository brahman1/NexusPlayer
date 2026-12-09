/**
 * The live player's Picture in Picture: the picture on screen (native or VLC) registers how to shrink
 * itself, and the player's button asks for it. The video then keeps playing in a small window over
 * the other apps. Without a button, only leaving the app did it, which nobody guessed.
 */
type Start = () => Promise<void> | void;
let current: Start | null = null;

export const livePictureInPicture = {
  /** The surface showing the live picture; the function returned unregisters it (fits a `useEffect`). */
  register(start: Start) {
    current = start;
    return () => { if (current === start) current = null; };
  },
  available: () => current !== null,
  /** Shrinks the picture; false when no picture can (none playing, or the device refuses). */
  async start() {
    if (!current) return false;
    try { await current(); return true; } catch { return false; }
  },
};
