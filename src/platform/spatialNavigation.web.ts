/**
 * Moves the focus with the remote's arrows, as React Native does on a TV: a browser moves it with Tab
 * only, and Samsung and LG TVs leave it to the web app.
 */
export type Box = { left: number; top: number; width: number; height: number };
export type Direction = 'up' | 'down' | 'left' | 'right';

/** The nearest box in that direction: distance along it, and twice as much across it (a row before a diagonal). */
export function nearestInDirection<T>(from: Box, candidates: { item: T; box: Box }[], direction: Direction): T | null {
  const center = (box: Box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
  const origin = center(from);
  let best: T | null = null;
  let bestScore = Infinity;
  for (const { item, box } of candidates) {
    const target = center(box);
    // Strictly beyond the current box's edge in that direction, so neighbors of the same row are not taken for the next one.
    const along = direction === 'down' ? box.top - (from.top + from.height) + 1 : direction === 'up' ? from.top - (box.top + box.height) + 1
      : direction === 'right' ? box.left - (from.left + from.width) + 1 : from.left - (box.left + box.width) + 1;
    if (along <= 0) continue;
    const across = direction === 'down' || direction === 'up' ? Math.abs(target.x - origin.x) : Math.abs(target.y - origin.y);
    const score = along + 2 * across;
    if (score < bestScore) { bestScore = score; best = item; }
  }
  return best;
}

const FOCUSABLE = 'button, a[href], input, textarea, select, [tabindex]:not([tabindex="-1"]), [role="button"], [role="link"]';
const DIRECTIONS: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

function visible(element: HTMLElement) {
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== 'hidden' && !element.closest('[aria-hidden="true"]');
}

export function startSpatialNavigation(root: Document = document) {
  root.addEventListener('keydown', (event) => {
    const direction = DIRECTIONS[event.key];
    if (!direction || event.defaultPrevented) return;
    const active = root.activeElement as HTMLElement | null;
    // In a text field, left and right move the caret.
    if (active && /^(INPUT|TEXTAREA)$/.test(active.tagName) && (direction === 'left' || direction === 'right')) return;
    const elements = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => element !== active && visible(element));
    if (!elements.length) return;
    event.preventDefault();
    const next = active && active !== root.body
      ? nearestInDirection(active.getBoundingClientRect(), elements.map((element) => ({ item: element, box: element.getBoundingClientRect() })), direction)
      : elements[0]!;
    if (!next) return;
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}
