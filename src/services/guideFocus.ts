type Slot = { startsAt: string; endsAt: string };

/**
 * The moment a guide cell stands for once the remote moved sideways onto it: now on the programme on
 * air, otherwise its start, or the start of the grid when it began earlier.
 */
export function cellMoment(slot: Slot, windowStart: number, now: number) {
  const start = Date.parse(slot.startsAt), end = Date.parse(slot.endsAt);
  return start <= now && now < end ? now : Math.max(start, windowStart);
}

/**
 * The cell to focus in a row reached by moving up or down, at `moment`: the programme covering it,
 * otherwise the closest one in view. Android would pick the nearest cell by its edges, and cells of
 * varying widths walk the focus towards later programmes row after row. -1 without a cell in view.
 */
export function cellAt(slots: readonly Slot[], moment: number, windowStart: number, windowEnd: number) {
  let best = -1, distance = Infinity;
  slots.forEach((slot, index) => {
    const start = Date.parse(slot.startsAt), end = Date.parse(slot.endsAt);
    if (end <= windowStart || start >= windowEnd) return;
    const away = moment < start ? start - moment : moment >= end ? moment - end + 1 : 0;
    if (away < distance) { best = index; distance = away; }
  });
  return best;
}
