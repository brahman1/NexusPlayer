import { nearestInDirection } from '../platform/spatialNavigation.web';
import { isTvBrowser } from '../platform/startup.web';
import { remoteEventOf } from '../platform/tv.web';

const box = (left: number, top: number, width = 100, height = 50) => ({ left, top, width, height });

describe('the TV web app remote (Samsung, LG)', () => {
  // A hero button above a row of three cards.
  const hero = box(0, 0, 200);
  const cards = [{ item: 'a', box: box(0, 100) }, { item: 'b', box: box(120, 100) }, { item: 'c', box: box(240, 100) }];

  it('moves to the nearest element in the direction pressed, along the row first', () => {
    expect(nearestInDirection(hero, cards, 'down')).toBe('a');
    expect(nearestInDirection(cards[0]!.box, cards, 'right')).toBe('b');
    expect(nearestInDirection(cards[2]!.box, cards, 'left')).toBe('b');
    expect(nearestInDirection(cards[1]!.box, [...cards, { item: 'hero', box: hero }], 'up')).toBe('hero');
    // Nothing further: the focus stays.
    expect(nearestInDirection(cards[2]!.box, cards, 'right')).toBeNull();
  });

  it('reads the keys of Samsung and LG remotes', () => {
    expect(remoteEventOf({ key: 'ArrowDown', keyCode: 40, type: 'keydown' })).toEqual({ eventType: 'down', eventKeyAction: 0 });
    expect(remoteEventOf({ key: 'Unidentified', keyCode: 10252, type: 'keyup' })).toEqual({ eventType: 'playPause', eventKeyAction: 1 });
    expect(remoteEventOf({ key: 'Unidentified', keyCode: 427, type: 'keyup' })).toEqual({ eventType: 'channelUp', eventKeyAction: 1 });
    expect(remoteEventOf({ key: 'a', keyCode: 65, type: 'keyup' })).toBeNull();
  });

  it('takes the TV layout on a Samsung or LG TV, or when asked', () => {
    expect(isTvBrowser('Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.5) AppleWebKit/537.36', '')).toBe(true);
    expect(isTvBrowser('Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36', '')).toBe(true);
    expect(isTvBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131', '')).toBe(false);
    expect(isTvBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131', '?tv=1')).toBe(true);
  });
});
