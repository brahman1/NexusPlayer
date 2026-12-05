/**
 * Channel keys like a real TV: a single press tunes at once; a run of presses tunes the first channel,
 * then only the one the keys stop on, so skipping through ten channels opens two streams, not ten.
 */
export class ZapBurst<T extends { id: string }> {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private tuned: string | null = null;
  private pending: T | null = null;

  constructor(private readonly settleMs: number) {}

  /** The channel the next press starts from while a run is going on. */
  get target() { return this.pending; }

  /** `tune` opens a channel; the one given with the last press of a run opens its last channel. */
  press(target: T, tune: (target: T) => void) {
    this.pending = target;
    if (this.timer) clearTimeout(this.timer);
    else { this.tuned = target.id; tune(target); }
    this.timer = setTimeout(() => {
      const last = this.pending;
      this.timer = null; this.pending = null;
      if (last && last.id !== this.tuned) tune(last);
      this.tuned = null;
    }, this.settleMs);
  }

  cancel() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null; this.pending = null; this.tuned = null;
  }
}
