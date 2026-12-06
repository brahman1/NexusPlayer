import { noteSelectKey, selectWasHeld } from '../navigation/selectHold';

it('reads OK held from the key events Android TV sends before the press reaches the card', () => {
  // A short press: only `select`, on release.
  noteSelectKey('select', 1_000);
  expect(selectWasHeld(1_010)).toBe(false);
  // Held: `longSelect` while held, then on release.
  noteSelectKey('longSelect', 2_300);
  expect(selectWasHeld(2_500)).toBe(true);
  noteSelectKey('longSelect', 2_500);
  expect(selectWasHeld(2_510)).toBe(true);
  // The next short press is a press again.
  noteSelectKey('select', 4_000);
  expect(selectWasHeld(4_010)).toBe(false);
  // An old hold is forgotten, and arrows change nothing.
  noteSelectKey('longSelect', 6_000);
  noteSelectKey('down', 6_100);
  expect(selectWasHeld(6_200)).toBe(true);
  expect(selectWasHeld(9_000)).toBe(false);
});
